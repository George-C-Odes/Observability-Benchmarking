# Go CI tools

This separate module locks `govulncheck` and its build dependencies without adding
scanner dependencies to either benchmark service. Renovate keeps its `go.mod`
and `go.sum` current and Dependabot keeps security updates. Renovate runs
`go mod tidy` after each update: the module has no Go source, so `go get` alone
leaves out the module checksums the build needs.
Both Go quality jobs include the checksum lock in their cache keys.

The Go language version follows `GO_VERSION` in `compose/.env`. Run
`node scripts/versions/sync-go-mod-versions.mjs` (or IntelliJ **[doc] Render Updates**)
after changing it; this updates every Go module without changing dependency
versions or checksums. Use `--check` to detect version drift without writing.

From the repository root, update the scanner and regenerate its dependency lock:

```sh
go -C .github/go-tools get -tool golang.org/x/vuln/cmd/govulncheck@<version>
go -C .github/go-tools mod tidy
```

Validate and build using the same readonly module mode as CI:

```sh
go -C .github/go-tools mod tidy -diff
go -C .github/go-tools mod verify
go -C .github/go-tools build -mod=readonly -o /tmp/govulncheck golang.org/x/vuln/cmd/govulncheck
```

Run the resulting binary as `/tmp/govulncheck ./...` from the service module being
scanned; without a package pattern it exits with an error. Scanner versions
and build dependencies are locked; the vulnerability database remains current.
The workflows retain their existing advisory `continue-on-error` behavior.
