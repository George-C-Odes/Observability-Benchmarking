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
	"github.com/opencontainers/go-digest"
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
// endpoint issues for the login and to callers that send none. It answers
// anonymous manifest requests with the refuse status, if one is set, for GET
// alone as Docker Hub does, or for HEAD too. It records the logins it was sent
// and counts manifest requests.
type registry struct {
	*httptest.Server
	login                string
	refuse               int
	refuseHead           bool
	sent                 []string
	config, manifest     []byte
	manifests, anonymous int
}

const baseImageUser = "65532"

func newRegistry(t *testing.T, login string, refuse int) *registry {
	t.Helper()
	config := encode(t, map[string]any{
		"architecture": "amd64", "os": "linux", "rootfs": map[string]any{"type": "layers"},
		"config": map[string]any{"User": baseImageUser},
	})
	manifest := encode(t, map[string]any{
		"schemaVersion": 2, "mediaType": ocispecs.MediaTypeImageManifest, "layers": []any{},
		"config": ocispecs.Descriptor{MediaType: ocispecs.MediaTypeImageConfig, Digest: digest.FromBytes(config), Size: int64(len(config))},
	})
	r := &registry{login: login, refuse: refuse, config: config, manifest: manifest}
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
	token := "anonymous"
	if login != ":" {
		r.sent = append(r.sent, login)
		if login != r.login {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		token = "authenticated"
	}
	_, _ = fmt.Fprintf(w, `{"token":%q,"access_token":%q}`, token, token)
}

func (r *registry) serveImage(w http.ResponseWriter, req *http.Request) {
	authorization := req.Header.Get("Authorization")
	if authorization != "Bearer anonymous" && authorization != "Bearer authenticated" {
		w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer realm="%s/token",service="test",scope="repository:app:pull"`, r.URL))
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	body, mediaType := r.config, ocispecs.MediaTypeImageConfig
	if strings.Contains(req.URL.Path, "/manifests/") {
		r.manifests++
		if authorization == "Bearer anonymous" {
			r.anonymous++
			if r.refuse != 0 && (r.refuseHead || req.Method == http.MethodGet) {
				w.WriteHeader(r.refuse)
				return
			}
		}
		body, mediaType = r.manifest, ocispecs.MediaTypeImageManifest
	}
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Content-Length", fmt.Sprint(len(body)))
	w.Header().Set("Docker-Content-Digest", digest.FromBytes(body).String())
	if req.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

func (r *registry) image(tag string) string {
	return strings.TrimPrefix(r.URL, "http://") + "/app:" + tag
}

func loginAs(username, secret string) credentials {
	return func(string) (string, string, error) { return username, secret, nil }
}

func lookUp(resolver *registryResolver, ref string) error {
	_, _, _, err := resolver.ResolveImageConfig(context.Background(), ref, sourceresolver.Opt{})
	return err
}

func TestLookupsAreAnonymousUntilRateLimited(t *testing.T) {
	server := newRegistry(t, "user:synthetic", 0)
	resolver := newRegistryResolver(loginAs("user", "synthetic"))
	file := resolveFile(context.Background(), []byte("FROM "+server.image("1")+"\n"), resolver, nil)
	if file.Error != "" {
		t.Fatal(file.Error)
	}
	if user := file.Stages[0].User; user != baseImageUser {
		t.Errorf("user %q, want the base image's %s", user, baseImageUser)
	}
	if len(server.sent) != 0 {
		t.Errorf("the registry received %v without a rate limit", server.sent)
	}
	// Repeated lookups must not count against a pull limit.
	before := server.manifests
	if err := lookUp(resolver, server.image("1")); err != nil {
		t.Fatal(err)
	}
	if server.manifests != before {
		t.Errorf("%d more manifest requests for a resolved image", server.manifests-before)
	}
}

func TestRateLimitedLookupLogsIn(t *testing.T) {
	for _, refuseHead := range []bool{false, true} {
		server := newRegistry(t, "user:synthetic", http.StatusTooManyRequests)
		server.refuseHead = refuseHead
		resolver := newRegistryResolver(loginAs("user", "synthetic"))
		if err := lookUp(resolver, server.image("1")); err != nil {
			t.Fatalf("HEAD refused %t: %v", refuseHead, err)
		}
		if !slices.Contains(server.sent, "user:synthetic") {
			t.Errorf("HEAD refused %t: the registry received %v, want the login", refuseHead, server.sent)
		}
		// Later images go straight to the login.
		before := server.anonymous
		if err := lookUp(resolver, server.image("2")); err != nil {
			t.Fatal(err)
		}
		if before == 0 || server.anonymous != before {
			t.Errorf("HEAD refused %t: %d anonymous requests, then %d more", refuseHead, before, server.anonymous-before)
		}
	}
}

func TestOnlyRateLimitsLogIn(t *testing.T) {
	server := newRegistry(t, "user:synthetic", http.StatusForbidden)
	if err := lookUp(newRegistryResolver(loginAs("user", "synthetic")), server.image("1")); err == nil {
		t.Error("a forbidden image resolved")
	}
	if len(server.sent) != 0 {
		t.Errorf("the registry received %v after a 403", server.sent)
	}
}

func TestRejectedLoginFails(t *testing.T) {
	server := newRegistry(t, "user:synthetic", http.StatusTooManyRequests)
	err := lookUp(newRegistryResolver(loginAs("user", "wrong-secret")), server.image("1"))
	if err == nil {
		t.Fatal("a rejected login resolved the image")
	}
	if strings.Contains(err.Error(), "wrong-secret") {
		t.Errorf("error %q contains the secret", err)
	}
	if !strings.Contains(err.Error(), "the login failed too") {
		t.Errorf("error %q does not name the login", err)
	}
	if !slices.Contains(server.sent, "user:wrong-secret") {
		t.Errorf("the registry received %v, want the rejected login", server.sent)
	}
}

// A rate limit elsewhere, or without a login, stays an error.
func TestHubLoginStaysWithDockerHub(t *testing.T) {
	for _, values := range []map[string]string{nil, {hubUsernameEnv: "user", hubTokenEnv: "synthetic"}} {
		server := newRegistry(t, "user:synthetic", http.StatusTooManyRequests)
		login, err := hubCredentials(environment(values))
		if err != nil {
			t.Fatal(err)
		}
		resolver := newRegistryResolver(login)
		if err := lookUp(resolver, server.image("1")); !isRateLimit(err) {
			t.Errorf("got %v, want the 429", err)
		}
		if len(server.sent) != 0 {
			t.Errorf("another registry received %v", server.sent)
		}
		if resolver.limited {
			t.Error("another registry's rate limit turned the login on")
		}
		if hub := resolver.hasLogin("docker.io/library/alpine:3.25"); hub != (values != nil) {
			t.Errorf("login for Docker Hub: %t with %d variables set", hub, len(values))
		}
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
