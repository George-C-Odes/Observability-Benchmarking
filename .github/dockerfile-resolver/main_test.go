package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/moby/buildkit/client/llb/sourceresolver"
	digest "github.com/opencontainers/go-digest"
)

// fakeResolver answers every lookup with one layerless configuration and
// records what it was asked for, standing in for a registry.
type fakeResolver struct {
	config  []byte
	lookups []string
}

func (f *fakeResolver) ResolveImageConfig(_ context.Context, ref string, _ sourceresolver.Opt) (string, digest.Digest, []byte, error) {
	f.lookups = append(f.lookups, ref)
	return ref, "", f.config, nil
}

func newFake(t *testing.T, onBuild ...string) *fakeResolver {
	t.Helper()
	config, err := json.Marshal(map[string]any{
		"architecture": "amd64", "os": "linux", "rootfs": map[string]any{"type": "layers"},
		"config": map[string]any{"OnBuild": onBuild},
	})
	if err != nil {
		t.Fatal(err)
	}
	return &fakeResolver{config: config}
}

func trust(registries ...string) map[string]struct{} {
	set := map[string]struct{}{}
	for _, registry := range registries {
		set[registry] = struct{}{}
	}
	return set
}

func TestUntrustedRegistriesAreNotContacted(t *testing.T) {
	for _, source := range []string{
		"FROM untrusted.example/app:1\nUSER 1\n",
		"FROM alpine:3.25 AS build\nFROM untrusted.example/app:1\nUSER 1\n",
		"FROM untrusted.example/app:1 AS unused\nFROM alpine:3.25\nUSER 1\n",
		"FROM alpine:3.25\nCOPY --from=untrusted.example/app:1 /x /x\nUSER 1\n",
		"FROM alpine:3.25\nRUN --mount=from=untrusted.example/app:1,target=/x true\nUSER 1\n",
		"ARG BASE=localhost:5000/app:1\nFROM ${BASE}\nUSER 1\n",
	} {
		fake := newFake(t)
		file := resolveFile(context.Background(), []byte(source), fake, trust("docker.io"))
		if !strings.Contains(file.Error, "is not trusted, so it was not contacted") {
			t.Errorf("%q: error %q, want an untrusted-registry error", source, file.Error)
		}
		for _, ref := range fake.lookups {
			if !strings.HasPrefix(ref, "docker.io/") {
				t.Errorf("%q: looked up %s", source, ref)
			}
		}
	}
}

func TestTrustedRegistryList(t *testing.T) {
	if trusted, err := parseTrusted("", false); err != nil || trusted != nil {
		t.Errorf("no flag: %v, %v; want every registry trusted", trusted, err)
	}
	for _, list := range []string{"", " ", ",", " , "} {
		if trusted, err := parseTrusted(list, true); err == nil {
			t.Errorf("-trusted-registries %q: %v, want an error", list, trusted)
		}
	}
	trusted, err := parseTrusted(" docker.io,,gcr.io ", true)
	if err != nil || len(trusted) != 2 {
		t.Errorf("got %v, %v; want docker.io and gcr.io", trusted, err)
	}
	for _, registry := range []string{"docker.io", "gcr.io"} {
		if _, ok := trusted[registry]; !ok {
			t.Errorf("%s missing from %v", registry, trusted)
		}
	}
}

func TestTrustedRegistriesResolve(t *testing.T) {
	source := "FROM alpine:3.25\nCOPY --from=gcr.io/distroless/static:nonroot /x /x\nUSER 1\n"
	fake := newFake(t)
	file := resolveFile(context.Background(), []byte(source), fake, trust("docker.io", "gcr.io"))
	if file.Error != "" {
		t.Fatal(file.Error)
	}
	want := []string{"docker.io/library/alpine:3.25", "gcr.io/distroless/static:nonroot"}
	if strings.Join(file.Images, " ") != strings.Join(want, " ") {
		t.Errorf("images %v, want %v", file.Images, want)
	}
	// Without an allowlist every registry is looked up.
	if file := resolveFile(context.Background(), []byte(source), newFake(t), nil); file.Error != "" {
		t.Fatal(file.Error)
	}
}

// A base image's ONBUILD trigger can declare an ARG TARGETSTAGE default, which
// the build argument restoring the final build's TARGETSTAGE would override.
func TestBaseImageTargetStageTriggers(t *testing.T) {
	multiStage := "FROM alpine:3.25 AS build\nFROM alpine:3.25\nUSER 1\n"
	file := resolveFile(context.Background(), []byte(multiStage), newFake(t, "ARG TARGETSTAGE=x"), nil)
	if !strings.Contains(file.Error, "ONBUILD trigger names TARGETSTAGE") {
		t.Errorf("error %q, want the TARGETSTAGE trigger error", file.Error)
	}
	if len(file.Stages) != 0 {
		t.Errorf("stages %v reported for an unresolvable file", file.Stages)
	}
	// One stage resolves only as the final build, so the trigger cannot diverge.
	if file := resolveFile(context.Background(), []byte("FROM alpine:3.25\nUSER 1\n"), newFake(t, "ARG TARGETSTAGE=x"), nil); file.Error != "" {
		t.Error(file.Error)
	}
	if file := resolveFile(context.Background(), []byte(multiStage), newFake(t, "RUN true"), nil); file.Error != "" {
		t.Error(file.Error)
	}
}

func TestStageBase(t *testing.T) {
	const alpine, busybox = "docker.io/library/alpine:3.25", "docker.io/library/busybox:1.37"
	for source, want := range map[string][]string{
		// The last assignment wins, also when one ARG sets several arguments.
		"ARG BASE=alpine:3.25\nARG OTHER=1 BASE=busybox:1.37\nFROM alpine:3.25 AS build\nFROM ${BASE}\n": {alpine, busybox},
		"FROM alpine:3.25 AS One\nFROM one AS two\nFROM two\n":                                           {alpine, alpine, alpine},
		"FROM alpine:3.25 AS build\nFROM scratch\nCOPY --from=build /x /x\n":                             {alpine, ""},
		"FROM alpine:3.25\nCOPY --from=busybox:1.37 /x /x\n":                                             {alpine},
		"FROM alpine:3.25 AS build\nARG BASE=ignored:1\nRUN echo \\\nFROM ignored\nFROM busybox:1.37\n":  {alpine, busybox},
	} {
		file := resolveFile(context.Background(), []byte(source), newFake(t), nil)
		if file.Error != "" {
			t.Errorf("%q: %s", source, file.Error)
			continue
		}
		got := make([]string, 0, len(file.Stages))
		for _, stage := range file.Stages {
			got = append(got, stage.Base)
		}
		if strings.Join(got, " ") != strings.Join(want, " ") {
			t.Errorf("%q: bases %q, want %q", source, got, want)
		}
	}
}
