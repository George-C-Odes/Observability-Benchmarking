# Dockerfile resolver

`scripts/ci/dockerfile-policy.test.mjs` uses this tool instead of parsing Dockerfiles itself. It runs
BuildKit's own Dockerfile frontend (`dockerfile2llb`), the code `docker build` runs, without running any build
step. It reads the Dockerfiles as JSON on standard input, so it opens no paths itself. For each Dockerfile it
prints JSON with:

- `syntax`: the `# syntax` directive, where `docker build` reads it: at the top of the file;
- `stages`: each stage's name and the user it ends with, after `ARG`, `ENV`, stage inheritance and the base
  image's own `USER`, and whether the stage has its own `USER` instruction (`setsUser`), which tells a `USER`
  that expanded to nothing from an omitted one. Every stage but the last resolves with itself as the target, so the resolver restores
  the final build's `TARGETSTAGE` with a build argument, and fails a file in which an `ARG TARGETSTAGE`
  default or an `ONBUILD` trigger naming `TARGETSTAGE` would make that inexact;
- each stage also has a `base`: the external image it starts from, directly or through earlier stages, normalized
  and empty for `scratch`. It comes from the `FROM` instructions alone, without images `COPY --from` pulls in;
- `images`: every image reference the frontend looks up (`FROM`, `COPY --from`, `RUN --mount=from`),
  normalized, with the digest a registry lookup returned. They are recorded at lookup, because the frontend
  treats a base image without layers as `scratch` and records no pull for it;
- `warnings`: the frontend's build checks for all stages, as `docker build --check` reports them, plus those
  from resolving each stage, which also runs the `ONBUILD` triggers of stages the last one does not reach;
- `checkSkips`: the checks a `# check=skip=...` directive, or a `# check` comment directly above an
  instruction, turns off. The policy rejects them.

With `-trusted-registries docker.io,...` every image lookup (`FROM`, `COPY --from`, `RUN --mount=from`) in any
other registry fails before a request is sent; the policy test passes the `.hadolint.yaml` list. The flag must name a
registry: given empty, it is an error rather than trusting every registry.

BuildKit resolves independent stages concurrently, and the registry resolver does not guard its cache, so the
resolver serializes lookups and warnings behind one mutex.

## Docker Hub login

Docker Hub limits anonymous pulls per IP address, which hosted runners share, so an anonymous lookup can fail
with `429 Too Many Requests` whatever the change under test. Lookups start out anonymous. When Docker Hub
answers 429 and `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` are set, the resolver logs in, and stays logged in for
the rest of that run. It sends the login to no other registry. With only one variable set, it fails.

The login is not used first because an account has one allowance for every job: 200 pulls per 6 hours on a
free plan, while one policy test run takes about 10 and busy hours have had over 50 runs. A rejected login
therefore fails only the runs that needed it, and the error names both the rate limit and the login. BuildKit's
own `imagemetaresolver` accepts no credentials and ignores `docker login`, so `registry.go` replaces it.

Workflow Quality and Sonar pass both from repository secrets of the same names. Use a Docker Hub personal
access token with the **Public Repo Read-only** permission. Fork pull requests receive no secrets and stay
anonymous, as do Dependabot's unless both are also added as Dependabot secrets.

The policy test applies the repository's rules to that output. The resolver itself enforces no policy.

## Version pairing

`go.mod` pins a BuildKit release whose frontend code is the exact `docker/dockerfile` release every `# syntax`
line pins, by version tag and digest. The resolver reports the BuildKit version it was linked with and the
frontend release recorded for it in `frontendReleases` (`main.go`), and the policy test fails unless go.mod,
that pair and every syntax pin agree. `-labs` pins are the same release with experimental flags enabled,
which the stable resolver rejects as unknown flags. The four action Dockerfiles have no `# syntax` line:
the runner builds them with its own frontend.

Renovate updates `docker/dockerfile` and `github.com/moby/buildkit` in one PR. Before either moves, record
the BuildKit release with the frontend release it contains: the tags of a new pair are one commit, and a
BuildKit patch release that changes nothing under the frontend keeps its predecessor's frontend:

```sh
git ls-remote --tags https://github.com/moby/buildkit 'refs/tags/dockerfile/1.29.0^{}' 'refs/tags/v0.35.0^{}'
git diff --stat v0.35.0 v0.35.2 -- frontend/dockerfile frontend/dockerui
```

The Go language version follows `GO_VERSION` in `compose/.env`, through
`node scripts/versions/sync-go-mod-versions.mjs`.

## Run

The policy test builds the resolver itself, so it needs the Go version in `go.mod`. Repository Dockerfiles are
resolved against their registries, as a build would, so the test also needs network access. Its fixtures use
`-offline`, which gives every base image an empty configuration. `go test ./...` covers what fixtures cannot
observe: that an untrusted registry receives no request, the Docker Hub login, and base-image `ONBUILD` triggers.

```sh
go -C .github/dockerfile-resolver build -mod=readonly -trimpath -o /tmp/dockerfile-resolver .
node -e 'const fs = require("fs"); const path = process.argv[1];
  process.stdout.write(JSON.stringify([{ path, source: fs.readFileSync(path, "utf8") }]))' \
  services/go/enhanced/Dockerfile | /tmp/dockerfile-resolver
printf '%s' '[{"path": "fixture", "source": "FROM alpine:3.25\nUSER 1\n"}]' | /tmp/dockerfile-resolver -offline
```

Workflow Quality also runs `go mod verify`, `go mod tidy -diff`, `go vet` and `gofmt` on this module.
