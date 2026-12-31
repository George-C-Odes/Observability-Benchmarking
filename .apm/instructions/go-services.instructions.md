---
description: "Go benchmark service conventions and validation"
applyTo: "services/go/**"
---

# Go Benchmark Services

- Start with the module's `README.md`, `go.mod`, and `Makefile`. Parity rules: `benchmark-services.instructions.md`.
- Fiber v3, in `services/go/fiber`: `cmd/server` is the entry point, and `internal/*` packages have their tests beside them.

## Validate

From the changed module:

```bash
go test ./... -race -count=1
go vet ./...
golangci-lint run
```

Run `go mod tidy` only when imports change, then inspect `go.mod` and `go.sum`. Go quality runs `govulncheck` on every change under `services/go/`, because a source edit can start calling a vulnerable function; when dependencies change, dependency review also runs on the pull request. Build the locked scanner as `.github/go-tools/README.md` describes, then run `/tmp/govulncheck ./...` from the changed module before pushing. Without a package pattern it scans nothing and exits with an error.
