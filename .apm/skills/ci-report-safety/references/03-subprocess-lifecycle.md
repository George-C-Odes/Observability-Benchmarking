# 3. Bound the full subprocess lifecycle

- Give Git/utility, scan, export, and removal separate sensible limits. Budget their combined duration below the CI job limit, leaving time for setup and artifact uploads.
- curl's `--retry-max-time` only stops new retries; an attempt in flight plus retry delays can exceed it. Bound each source with `timeout --kill-after=<s> "$MAX_TIME" curl …`, keep the fallback on expiry, and test it with a fake that hangs. A test stand-in must then be an executable on `PATH`, since `timeout` cannot call shell functions.
- A timeout on `wait()` does not bound an earlier blocking stdout loop. Use a streaming-aware deadline covering silent, partial-line, continuously emitting, and closed-pipe-but-still-running processes. Avoid an unbounded context-manager wait after timeout; bound client termination/reaping and reader shutdown too.
- Timeout, startup, copy, and cleanup failures must remain nonzero. Independently attempt cleanup after failures; a hung export must not block removal forever. Preserve earlier scan failures rather than replacing them with successful cleanup.
- Test real short-lived subprocesses as well as mocked lifecycle failures. A killed Docker client is not proof that the daemon removed its container; verify removal separately and describe failed cleanup attempts honestly.
- Preserve logs and available scan evidence after failure. Test missing/malformed outputs and the actual CLI exit status, not only an internal boolean.
