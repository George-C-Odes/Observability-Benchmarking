// Command dockerfile-resolver resolves Dockerfiles with BuildKit's own
// Dockerfile frontend, without running any build step. For each file it prints
// the user every stage ends with, the images the build would pull and the
// frontend's check warnings, as JSON on standard output. The repository's
// Dockerfile policy test applies its rules to that output.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"runtime/debug"
	"sort"
	"strings"
	"time"

	"github.com/moby/buildkit/client/llb"
	"github.com/moby/buildkit/client/llb/imagemetaresolver"
	"github.com/moby/buildkit/client/llb/sourceresolver"
	"github.com/moby/buildkit/frontend/dockerfile/dockerfile2llb"
	"github.com/moby/buildkit/frontend/dockerfile/instructions"
	"github.com/moby/buildkit/frontend/dockerfile/parser"
	"github.com/moby/buildkit/frontend/dockerui"
	"github.com/moby/buildkit/solver/pb"
	digest "github.com/opencontainers/go-digest"
	ocispecs "github.com/opencontainers/image-spec/specs-go/v1"
)

const buildkitModule = "github.com/moby/buildkit"

// The docker/dockerfile release line each BuildKit minor release line ships.
// dockerfile/1.29.0 and v0.35.0 are the same commit:
//
//	git ls-remote --tags https://github.com/moby/buildkit 'refs/tags/dockerfile/1.29.0^{}' 'refs/tags/v0.35.0^{}'
//
// Add the new pair, checked the same way, when either pin moves to a new minor.
var frontendReleases = map[string]string{"v0.35": "1.29"}

// The hosted runners and every image in this repository are linux/amd64.
var platform = ocispecs.Platform{OS: "linux", Architecture: "amd64"}

type report struct {
	Buildkit string       `json:"buildkit"`
	Frontend string       `json:"frontend"`
	Files    []fileReport `json:"files"`
}

type fileReport struct {
	Path     string        `json:"path"`
	Error    string        `json:"error,omitempty"`
	Warnings []string      `json:"warnings"`
	Stages   []stageReport `json:"stages"`
	Images   []string      `json:"images"`
}

type stageReport struct {
	Name  string `json:"name"`
	Final bool   `json:"final"`
	User  string `json:"user"`
}

// offlineResolver gives every base image an empty configuration, so fixtures
// resolve without a registry. Repository Dockerfiles use the registry, because
// a base image's own USER and ENV change the result. The placeholder layer
// matters: the frontend treats an image without layers as scratch and records
// no pull for it.
type offlineResolver struct{}

func (offlineResolver) ResolveImageConfig(_ context.Context, ref string, _ sourceresolver.Opt) (string, digest.Digest, []byte, error) {
	config, err := json.Marshal(ocispecs.Image{
		Platform: platform,
		RootFS:   ocispecs.RootFS{Type: "layers", DiffIDs: []digest.Digest{digest.FromString("offline placeholder layer")}},
	})
	return ref, "", config, err
}

func main() {
	offline := flag.Bool("offline", false, "give base images an empty configuration instead of reading it from their registry")
	flag.CommandLine.SetOutput(os.Stderr)
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: dockerfile-resolver [-offline] [--] DOCKERFILE...")
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() == 0 {
		flag.Usage()
		os.Exit(2)
	}
	if err := run(*offline, flag.Args()); err != nil {
		fmt.Fprintln(os.Stderr, "dockerfile-resolver:", err)
		os.Exit(2)
	}
}

func run(offline bool, paths []string) error {
	buildkit, frontend, err := frontendVersion()
	if err != nil {
		return err
	}
	var resolver llb.ImageMetaResolver = offlineResolver{}
	if !offline {
		resolver = imagemetaresolver.Default()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	out := report{Buildkit: buildkit, Frontend: frontend, Files: []fileReport{}}
	for _, path := range paths {
		source, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		file := resolveFile(ctx, source, resolver)
		file.Path = path
		out.Files = append(out.Files, file)
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	return encoder.Encode(out)
}

// frontendVersion reads the BuildKit version this binary was built with, so the
// reported pairing cannot drift from go.mod.
func frontendVersion() (string, string, error) {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "", "", errors.New("no build information: build the resolver in module mode")
	}
	for _, dep := range info.Deps {
		if dep.Replace != nil {
			dep = dep.Replace
		}
		if dep.Path != buildkitModule {
			continue
		}
		parts := strings.SplitN(dep.Version, ".", 3)
		if len(parts) < 2 {
			return "", "", fmt.Errorf("unexpected %s version %q", buildkitModule, dep.Version)
		}
		frontend, ok := frontendReleases[parts[0]+"."+parts[1]]
		if !ok {
			return "", "", fmt.Errorf("no docker/dockerfile release recorded for %s %s; add it to frontendReleases", buildkitModule, dep.Version)
		}
		return dep.Version, frontend, nil
	}
	return "", "", fmt.Errorf("%s is not linked into this binary", buildkitModule)
}

func resolveFile(ctx context.Context, source []byte, resolver llb.ImageMetaResolver) fileReport {
	file := fileReport{Warnings: []string{}, Stages: []stageReport{}, Images: []string{}}
	ast, err := parser.Parse(strings.NewReader(string(source)))
	if err != nil {
		file.Error = err.Error()
		return file
	}
	stages, _, err := instructions.Parse(ast.AST, nil)
	if err != nil {
		file.Error = err.Error()
		return file
	}
	if len(stages) == 0 {
		file.Error = "no FROM instruction"
		return file
	}
	images := map[string]struct{}{}
	warnings := map[string]struct{}{}
	for index, stage := range stages {
		final := index == len(stages)-1
		if !final && stage.Name == "" {
			file.Error = fmt.Sprintf("stage %d has no name, so it cannot be resolved on its own; add AS <name>", index)
			return file
		}
		target := stage.Name
		if final {
			// An empty target is the last stage. AllStages makes the frontend
			// dispatch and check every stage, as docker build --check does.
			target = ""
		}
		user, err := resolveStage(ctx, source, target, final, resolver, images, warnings)
		if err != nil {
			file.Error = err.Error()
			return file
		}
		file.Stages = append(file.Stages, stageReport{Name: stage.Name, Final: final, User: user})
	}
	file.Images = sortedKeys(images)
	file.Warnings = sortedKeys(warnings)
	return file
}

func resolveStage(ctx context.Context, source []byte, target string, final bool, resolver llb.ImageMetaResolver, images, warnings map[string]struct{}) (string, error) {
	targetPlatform := platform
	result, err := dockerfile2llb.Dockerfile2LLB(ctx, source, dockerfile2llb.ConvertOpt{
		Config:         dockerui.Config{BuildArgs: map[string]string{}, Target: target},
		MetaResolver:   resolver,
		TargetPlatform: &targetPlatform,
		AllStages:      final,
		Warn: func(rule, _, _, message string, location []parser.Range) {
			if !final {
				return // the final pass checks every stage
			}
			line := 0
			if len(location) > 0 {
				line = location[0].Start.Line
			}
			warnings[fmt.Sprintf("%d: %s: %s", line, rule, message)] = struct{}{}
		},
	})
	if err != nil {
		return "", err
	}
	definition, err := result.State.Marshal(ctx)
	if err != nil {
		return "", err
	}
	for _, raw := range definition.Def {
		var op pb.Op
		if err := op.UnmarshalVT(raw); err != nil {
			return "", err
		}
		if image, ok := strings.CutPrefix(op.GetSource().GetIdentifier(), "docker-image://"); ok {
			images[image] = struct{}{}
		}
	}
	if result.Image == nil {
		return "", errors.New("the frontend returned no image configuration")
	}
	return result.Image.Config.User, nil
}

func sortedKeys(set map[string]struct{}) []string {
	keys := make([]string, 0, len(set))
	for key := range set {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
