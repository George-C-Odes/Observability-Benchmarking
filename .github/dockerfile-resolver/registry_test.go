package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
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

// registry serves one image to holders of a bearer token. Its token endpoint
// issues one for the login, and to callers that send no login when anonymous
// is set. It records the logins it was sent and counts manifest requests.
type registry struct {
	*httptest.Server
	login            string
	anonymous        bool
	sent             []string
	config, manifest []byte
	manifests        int
}

const baseImageUser = "65532"

func newRegistry(t *testing.T, login string, anonymous bool) *registry {
	t.Helper()
	config := encode(t, map[string]any{
		"architecture": "amd64", "os": "linux", "rootfs": map[string]any{"type": "layers"},
		"config": map[string]any{"User": baseImageUser},
	})
	manifest := encode(t, map[string]any{
		"schemaVersion": 2, "mediaType": ocispecs.MediaTypeImageManifest, "layers": []any{},
		"config": ocispecs.Descriptor{MediaType: ocispecs.MediaTypeImageConfig, Digest: digest.FromBytes(config), Size: int64(len(config))},
	})
	r := &registry{login: login, anonymous: anonymous, config: config, manifest: manifest}
	r.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/token" {
			r.serveToken(w, req)
		} else {
			r.serveImage(w, req)
		}
	}))
	t.Cleanup(r.Close)
	return r
}

func encode(t *testing.T, value any) []byte {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func (r *registry) serveToken(w http.ResponseWriter, req *http.Request) {
	name, secret, _ := req.BasicAuth()
	if req.Method == http.MethodPost {
		name, secret = req.PostFormValue("username"), req.PostFormValue("password")
	}
	login := name + ":" + secret
	allowed := login == r.login
	if login == ":" {
		allowed = r.anonymous
	} else {
		r.sent = append(r.sent, login)
	}
	if !allowed {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	fmt.Fprint(w, `{"token":"issued","access_token":"issued"}`)
}

func (r *registry) serveImage(w http.ResponseWriter, req *http.Request) {
	if req.Header.Get("Authorization") != "Bearer issued" {
		w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer realm="%s/token",service="test",scope="repository:app:pull"`, r.URL))
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	body, mediaType := r.config, ocispecs.MediaTypeImageConfig
	if strings.Contains(req.URL.Path, "/manifests/") {
		r.manifests++
		body, mediaType = r.manifest, ocispecs.MediaTypeImageManifest
	}
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Content-Length", fmt.Sprint(len(body)))
	w.Header().Set("Docker-Content-Digest", digest.FromBytes(body).String())
	if req.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

func (r *registry) image() string { return strings.TrimPrefix(r.URL, "http://") + "/app:1" }

func TestRegistryResolverLogsIn(t *testing.T) {
	server := newRegistry(t, "user:synthetic", false)
	resolver := newRegistryResolver(func(string) (string, string, error) { return "user", "synthetic", nil })
	file := resolveFile(context.Background(), []byte("FROM "+server.image()+"\n"), resolver, nil)
	if file.Error != "" {
		t.Fatal(file.Error)
	}
	if user := file.Stages[0].User; user != baseImageUser {
		t.Errorf("user %q, want the base image's %s", user, baseImageUser)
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
	// The registry also serves anonymous callers, so falling back to one would succeed.
	server := newRegistry(t, "user:synthetic", true)
	resolver := newRegistryResolver(func(string) (string, string, error) { return "user", "wrong-secret", nil })
	_, _, _, err := resolver.ResolveImageConfig(context.Background(), server.image(), sourceresolver.Opt{})
	if err == nil {
		t.Fatal("a rejected login resolved the image")
	}
	if strings.Contains(err.Error(), "wrong-secret") {
		t.Errorf("error %q contains the secret", err)
	}
	if !slices.Contains(server.sent, "user:wrong-secret") {
		t.Errorf("the registry received %v, want the rejected login", server.sent)
	}
}

func TestHubLoginStaysWithDockerHub(t *testing.T) {
	server := newRegistry(t, "", true)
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

func TestCacheKeepsOSVersionsApart(t *testing.T) {
	windows := func(version string) ocispecs.Platform {
		return ocispecs.Platform{OS: "windows", Architecture: "amd64", OSVersion: version}
	}
	if cacheKey("app:1", windows("10.0.17763.1")) == cacheKey("app:1", windows("10.0.20348.1")) {
		t.Error("two Windows versions share one cache entry")
	}
}
