# Dockerfile resolver

`scripts/ci/dockerfile-policy.test.mjs` uses this tool instead of parsing Dockerfiles itself. It runs
BuildKit's own Dockerfile frontend (`dockerfile2llb`), the code `docker build` runs, without running any build
step. For each Dockerfile it prints JSON with:

- `stages`: each stage's name and the user it ends with, after `ARG`, `ENV`, stage inheritance and the base
  image's own `USER`;
- `images`: every image the build would pull (`FROM`, `COPY --from`, `RUN --mount=from`), normalized, with the
  digest a registry lookup returned;
- `warnings`: the frontend's build checks for all stages, as `docker build --check` reports them.

The policy test applies the repository's rules to that output. The resolver itself enforces no policy.

## Version pairing

`go.mod` pins the BuildKit release that ships the `docker/dockerfile` release every `# syntax` line pins. The
resolver reports the BuildKit version it was linked with and the frontend release recorded for it in
`frontendReleases` (`main.go`). The policy test fails when go.mod, that pair or a syntax pin disagree.
Renovate updates `docker/dockerfile` and `github.com/moby/buildkit` in one PR. When either moves to a new
minor release, check that the two tags are one commit and add the pair:

```sh
git ls-remote --tags https://github.com/moby/buildkit 'refs/tags/dockerfile/1.29.0^{}' 'refs/tags/v0.35.0^{}'
```

The Go language version follows `GO_VERSION` in `compose/.env`, through
`node scripts/versions/sync-go-mod-versions.mjs`.

## Run

The policy test builds the resolver itself, so it needs the Go version in `go.mod`. Repository Dockerfiles are
resolved against their registries, as a build would, so the test also needs network access. Its fixtures use
`-offline`, which gives every base image an empty configuration.

```sh
go -C .github/dockerfile-resolver build -mod=readonly -trimpath -o /tmp/dockerfile-resolver .
/tmp/dockerfile-resolver -- services/go/simple/Dockerfile
/tmp/dockerfile-resolver -offline -- path/to/fixture.Dockerfile
```

Workflow Quality also runs `go mod verify`, `go mod tidy -diff`, `go vet` and `gofmt` on this module.
