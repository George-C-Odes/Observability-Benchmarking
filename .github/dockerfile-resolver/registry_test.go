package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/moby/buildkit/client/llb/sourceresolver"
	digest "github.com/opencontainers/go-digest"
	ocispecs "github.com/opencontainers/image-spec/specs-go/v1"
)

func environment(values map[string]string) func(string) string {
	return func(name string) string { return values[name] }
}

func TestHubCredentials(t *testing.T) {
	for _, half := range []string{hubUsernameEnv, hubTokenEnv} {
		if _, err := hubCredentials(environment(map[string]string{half: "synthetic"})); err == nil {
			t.Errorf("only %s set: want an error", half)
		} else if strings.Contains(err.Error(), "synthetic") {
			t.Errorf("error %q repeats the value", err)
		}
	}
	login, err := hubCredentials(environment(map[string]string{hubUsernameEnv: "user", hubTokenEnv: "synthetic"}))
	if err != nil {
		t.Fatal(err)
	}
	if username, token, err := login("registry-1.docker.io"); err != nil || username != "user" || token != "synthetic" {
		t.Errorf("Docker Hub: got %q, %q, %v", username, token, err)
	}
	for _, host := range []string{"", "gcr.io", "quay.io", "registry-1.docker.io.example", "registry-1.docker.io:5000", "localhost:5000"} {
		if username, token, err := login(host); err != nil || username != "" || token != "" {
			t.Errorf("%q: got %q, %q, %v; want no credentials", host, username, token, err)
		}
	}
	anonymous, err := hubCredentials(environment(nil))
	if err != nil {
		t.Fatal(err)
	}
	if username, token, err := anonymous(hubHost); err != nil || username != "" || token != "" {
		t.Errorf("no login: got %q, %q, %v", username, token, err)
	}
}

// registry serves one image to holders of a bearer token, which its token
// endpoint issues for the login, or for anyone when no login is set. It
// records the credentials it was sent and counts manifest requests.
type registry struct {
	*httptest.Server
	username, password string
	sent               []string
	manifests          int
}

func newRegistry(t *testing.T, username, password string) *registry {
	t.Helper()
	encode := func(value any) []byte {
		data, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	config := encode(ocispecs.Image{Platform: platform, RootFS: ocispecs.RootFS{Type: "layers"}, Config: ocispecs.ImageConfig{User: "65532"}})
	manifest := encode(map[string]any{
		"schemaVersion": 2, "mediaType": ocispecs.MediaTypeImageManifest, "layers": []any{},
		"config": ocispecs.Descriptor{MediaType: ocispecs.MediaTypeImageConfig, Digest: digest.FromBytes(config), Size: int64(len(config))},
	})
	r := &registry{username: username, password: password}
	r.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/token" {
			user, secret, _ := req.BasicAuth()
			if req.Method == http.MethodPost {
				user, secret = req.PostFormValue("username"), req.PostFormValue("password")
			}
			if user != "" || secret != "" {
				r.sent = append(r.sent, user+":"+secret)
			}
			if user != r.username || secret != r.password {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			fmt.Fprint(w, `{"token":"issued","access_token":"issued"}`)
			return
		}
		if req.Header.Get("Authorization") != "Bearer issued" {
			w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer realm="%s/token",service="test",scope="repository:app:pull"`, r.URL))
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		body, mediaType := config, ocispecs.MediaTypeImageConfig
		if strings.Contains(req.URL.Path, "/manifests/") {
			r.manifests++
			body, mediaType = manifest, ocispecs.MediaTypeImageManifest
		}
		w.Header().Set("Content-Type", mediaType)
		w.Header().Set("Content-Length", fmt.Sprint(len(body)))
		w.Header().Set("Docker-Content-Digest", digest.FromBytes(body).String())
		if req.Method != http.MethodHead {
			_, _ = w.Write(body)
		}
	}))
	t.Cleanup(r.Close)
	return r
}

func (r *registry) image() string { return strings.TrimPrefix(r.URL, "http://") + "/app:1" }

func TestRegistryResolverLogsIn(t *testing.T) {
	server := newRegistry(t, "user", "synthetic")
	resolver := newRegistryResolver(func(string) (string, string, error) { return "user", "synthetic", nil })
	file := resolveFile(context.Background(), []byte("FROM "+server.image()+"\n"), resolver, nil)
	if file.Error != "" {
		t.Fatal(file.Error)
	}
	if user := file.Stages[0].User; user != "65532" {
		t.Errorf("user %q, want the base image's 65532", user)
	}
	if len(server.sent) == 0 {
		t.Error("the registry received no login")
	}
	// Repeated lookups must not count against a pull limit.
	before := server.manifests
	if _, _, _, err := resolver.ResolveImageConfig(context.Background(), server.image(), sourceresolver.Opt{}); err != nil {
		t.Fatal(err)
	}
	if server.manifests != before {
		t.Errorf("%d more manifest requests for a resolved image", server.manifests-before)
	}
}

func TestRejectedLoginFails(t *testing.T) {
	server := newRegistry(t, "user", "synthetic")
	resolver := newRegistryResolver(func(string) (string, string, error) { return "user", "wrong-secret", nil })
	_, _, _, err := resolver.ResolveImageConfig(context.Background(), server.image(), sourceresolver.Opt{})
	if err == nil {
		t.Fatal("a rejected login resolved the image")
	}
	if strings.Contains(err.Error(), "wrong-secret") {
		t.Errorf("error %q contains the secret", err)
	}
}

func TestHubLoginStaysWithDockerHub(t *testing.T) {
	server := newRegistry(t, "", "")
	login, err := hubCredentials(environment(map[string]string{hubUsernameEnv: "user", hubTokenEnv: "synthetic"}))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := newRegistryResolver(login).ResolveImageConfig(context.Background(), server.image(), sourceresolver.Opt{}); err != nil {
		t.Fatal(err)
	}
	if len(server.sent) != 0 {
		t.Errorf("another registry received %v", server.sent)
	}
}
