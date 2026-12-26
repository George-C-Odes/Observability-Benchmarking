package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/containerd/containerd/v2/core/remotes"
	"github.com/containerd/containerd/v2/core/remotes/docker"
	remoteerrors "github.com/containerd/containerd/v2/core/remotes/errors"
	"github.com/containerd/platforms"
	"github.com/distribution/reference"
	"github.com/moby/buildkit/client/llb/sourceresolver"
	"github.com/moby/buildkit/util/contentutil"
	"github.com/moby/buildkit/util/imageutil"
	"github.com/moby/buildkit/version"
	digest "github.com/opencontainers/go-digest"
	ocispecs "github.com/opencontainers/image-spec/specs-go/v1"
)

const (
	hubUsernameEnv = "DOCKERHUB_USERNAME"
	hubTokenEnv    = "DOCKERHUB_TOKEN" // #nosec G101 -- the variable's name, not a credential
	// The API host containerd contacts for docker.io images.
	hubHost = "registry-1.docker.io"
)

// credentials returns the username and secret for a registry host, both empty
// for an anonymous lookup.
type credentials func(host string) (string, string, error)

// hubCredentials reads a Docker Hub login from the environment and offers it
// to Docker Hub alone. Without one, lookups are anonymous, as in fork pull
// requests, which receive no secrets. Half a login is a configuration mistake.
func hubCredentials(getenv func(string) string) (credentials, error) {
	username, token := getenv(hubUsernameEnv), getenv(hubTokenEnv)
	if (username == "") != (token == "") {
		return nil, fmt.Errorf("set both %s and %s, or neither", hubUsernameEnv, hubTokenEnv)
	}
	return func(host string) (string, string, error) {
		if host != hubHost {
			return "", "", nil
		}
		return username, token, nil
	}, nil
}

// registryResolver is BuildKit's imagemetaresolver with credentials, which that
// package has no option for: it always looks images up anonymously. Lookups
// here are anonymous too until a registry the login is for answers 429. An
// account has one pull allowance for every job, while anonymous lookups are
// limited per runner IP, so the login is kept for the runners that need it. The
// collector serializes lookups, so no field needs a lock.
type registryResolver struct {
	login         credentials
	anonymous     remotes.Resolver
	authenticated remotes.Resolver
	limited       bool // an anonymous lookup was rate limited
	buffer        contentutil.Buffer
	cache         map[string]imageConfig
}

type imageConfig struct {
	digest digest.Digest
	config []byte
}

func newRegistryResolver(login credentials) *registryResolver {
	return &registryResolver{
		login:         login,
		anonymous:     newRemote(nil),
		authenticated: newRemote(login),
		buffer:        contentutil.NewBuffer(),
		cache:         map[string]imageConfig{},
	}
}

func newRemote(login credentials) remotes.Resolver {
	headers := http.Header{}
	headers.Set("User-Agent", version.UserAgent())
	authorizer := docker.NewDockerAuthorizer(docker.WithAuthHeader(headers), docker.WithAuthCreds(login))
	return docker.NewResolver(docker.ResolverOptions{
		Headers: headers,
		Hosts: docker.ConfigureDefaultRegistries(
			docker.WithAuthorizer(authorizer),
			docker.WithPlainHTTP(docker.MatchLocalhost),
		),
	})
}

func (r *registryResolver) ResolveImageConfig(ctx context.Context, ref string, opt sourceresolver.Opt) (string, digest.Digest, []byte, error) {
	target := platform
	if opt.ImageOpt != nil && opt.ImageOpt.Platform != nil {
		target = *opt.ImageOpt.Platform
	}
	key := cacheKey(ref, target)
	if found, ok := r.cache[key]; ok {
		return ref, found.digest, found.config, nil
	}
	dgst, config, err := r.lookUp(ctx, ref, &target)
	if err != nil {
		return "", "", nil, err
	}
	r.cache[key] = imageConfig{digest: dgst, config: config}
	return ref, dgst, config, nil
}

// lookUp logs in once an anonymous lookup is rate limited, and for the rest of
// the run: more anonymous attempts would only be refused again.
func (r *registryResolver) lookUp(ctx context.Context, ref string, target *ocispecs.Platform) (digest.Digest, []byte, error) {
	hasLogin := r.hasLogin(ref)
	if !r.limited || !hasLogin {
		dgst, config, err := imageutil.Config(ctx, ref, r.anonymous, r.buffer, nil, target)
		if !hasLogin || !isRateLimit(err) {
			return dgst, config, err
		}
		r.limited = true
	}
	dgst, config, err := imageutil.Config(ctx, ref, r.authenticated, r.buffer, nil, target)
	if err != nil {
		return "", nil, fmt.Errorf("anonymous lookups are rate limited, and the login failed too: %w", err)
	}
	return dgst, config, nil
}

// hasLogin reports whether the login is for the registry ref names.
func (r *registryResolver) hasLogin(ref string) bool {
	named, err := reference.ParseNormalizedNamed(ref)
	if err != nil {
		return false
	}
	host, err := docker.DefaultHost(reference.Domain(named))
	if err != nil {
		return false
	}
	username, _, err := r.login(host)
	return err == nil && username != ""
}

func isRateLimit(err error) bool {
	var status remoteerrors.ErrUnexpectedStatus
	return errors.As(err, &status) && status.StatusCode == http.StatusTooManyRequests
}

// cacheKey keeps apart platforms that differ only in OS version, which select
// different images from one index.
func cacheKey(ref string, target ocispecs.Platform) string {
	return ref + " " + platforms.FormatAll(target)
}
