# Dockerfile resolver

`scripts/ci/dockerfile-policy.test.mjs` uses this tool instead of parsing Dockerfiles itself. It runs
BuildKit's own Dockerfile frontend (`dockerfile2llb`), the code `docker build` runs, without running any build
step. It reads the Dockerfiles as JSON on standard input, so it opens no paths itself. For each Dockerfile it
prints JSON with:

- `stages`: each stage's name and the user it ends with, after `ARG`, `ENV`, stage inheritance and the base
  image's own `USER`;
- `images`: every image reference the frontend looks up (`FROM`, `COPY --from`, `RUN --mount=from`),
  normalized, with the digest a registry lookup returned. They are recorded at lookup, because the frontend
  treats a base image without layers as `scratch` and records no pull for it;
- `warnings`: the frontend's build checks for all stages, as `docker build --check` reports them;
- `checkSkips`: the checks a `# check=skip=...` directive turns off, which the policy rejects.

BuildKit resolves independent stages concurrently, and its registry resolver guards its cache only per
reference, so the resolver serializes lookups and warnings behind one mutex.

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
node -e 'const fs = require("fs"); const path = process.argv[1];
  process.stdout.write(JSON.stringify([{ path, source: fs.readFileSync(path, "utf8") }]))' \
  services/go/simple/Dockerfile | /tmp/dockerfile-resolver
printf '%s' '[{"path": "fixture", "source": "FROM alpine:3.25\nUSER 1\n"}]' | /tmp/dockerfile-resolver -offline
```

Workflow Quality also runs `go mod verify`, `go mod tidy -diff`, `go vet` and `gofmt` on this module.
