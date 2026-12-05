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

Run `go mod tidy` only when imports change, then inspect `go.mod` and `go.sum`.
