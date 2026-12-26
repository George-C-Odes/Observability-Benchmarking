package main

import (
	"context"
	"fmt"
	"net/http"

	"github.com/containerd/containerd/v2/core/remotes"
	"github.com/containerd/containerd/v2/core/remotes/docker"
	"github.com/containerd/platforms"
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
// package has no option for: it always looks images up anonymously. The
// collector serializes lookups, so the cache needs no lock.
type registryResolver struct {
	remote remotes.Resolver
	buffer contentutil.Buffer
	cache  map[string]imageConfig
}

type imageConfig struct {
	digest digest.Digest
	config []byte
}

func newRegistryResolver(login credentials) *registryResolver {
	headers := http.Header{}
	headers.Set("User-Agent", version.UserAgent())
	authorizer := docker.NewDockerAuthorizer(docker.WithAuthHeader(headers), docker.WithAuthCreds(login))
	return &registryResolver{
		remote: docker.NewResolver(docker.ResolverOptions{
			Headers: headers,
			Hosts: docker.ConfigureDefaultRegistries(
				docker.WithAuthorizer(authorizer),
				docker.WithPlainHTTP(docker.MatchLocalhost),
			),
		}),
		buffer: contentutil.NewBuffer(),
		cache:  map[string]imageConfig{},
	}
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
	dgst, config, err := imageutil.Config(ctx, ref, r.remote, r.buffer, nil, &target)
	if err != nil {
		return "", "", nil, err
	}
	r.cache[key] = imageConfig{digest: dgst, config: config}
	return ref, dgst, config, nil
}

// cacheKey keeps apart platforms that differ only in OS version, which select
// different images from one index.
func cacheKey(ref string, target ocispecs.Platform) string {
	return ref + " " + platforms.FormatAll(target)
}
