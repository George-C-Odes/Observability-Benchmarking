---
description: "Go benchmark service conventions and validation"
applyTo: "services/go/**"
---

# Go Benchmark Services

- Fiber v3; OTel instrumentation must match the Java pipeline's signals and `service.name` conventions.
- `simple/` keeps everything in `cmd/server`; `enhanced/` uses `internal/*` packages with tests beside them.
- Validate from the changed module: `go test ./... -race -count=1`, `go vet ./...`, `golangci-lint run`. Run `go mod tidy` only when imports change, then inspect `go.mod` and `go.sum`.
