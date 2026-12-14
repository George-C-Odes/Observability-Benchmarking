---
description: "Go benchmark service conventions and validation"
applyTo: "services/go/**"
---

# Go Benchmark Services

- Start with the module's `README.md`, `go.mod`, and `Makefile`. Parity rules: `benchmark-services.instructions.md`.
- Fiber v3. `simple/` keeps everything in `cmd/server`; `enhanced/` uses `internal/*` packages with tests beside them.

## Validate

From the changed module:

```bash
go test ./... -race -count=1
go vet ./...
golangci-lint run
```

Run `go mod tidy` only when imports change, then inspect `go.mod` and `go.sum`. When dependencies change, CI also runs dependency review on the pull request and `govulncheck` in Go quality: build the locked scanner as `.github/go-tools/README.md` describes and run it from the changed module before pushing.
