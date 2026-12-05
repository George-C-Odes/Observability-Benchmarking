# 9. Version pins, generated locks, and relays

Applies to Renovate-managed pins and anything derived from them: `.github/release-tools.json`, `.github/*-lock.json`, `bundle-lock.json`, `compose/.env` versions, POM and package versions, and the relay in `scripts/versions/renovate-framework-sync.mjs`.

- Tests must survive the next routine update. Do not pair a live pin or lock with a hard-coded "next" version, digest, asset ID, or error message: once Renovate reaches that version, the test fails on a correct PR (or stops testing what it claims). Either seed fixed synthetic fixtures (build locks with the production formatter, such as `formatReleaseLock`) or derive every comparison from the live value (for example, bump its patch). Keep one separate test that checks the live file's format.
- Prove it with a simulated bump: temporarily set the live pin and its lock to the next version, run the affected suites, restore both files, and confirm that `git diff` shows no pin or lock change. Report the result with the validation evidence.
  For release-tool pins and locks (`.github/release-tools.json`, `.github/golangci-lint-lock.json`, `.github/qodana-cli-lock.json`), bump both the pin and its lock (for example `2.15.0` to `2.16.0`) and run:

  ```bash
  node --test scripts/ci/release-lock.test.mjs scripts/ci/qodana-cli-asset.test.mjs scripts/ci/golangci-lint-asset.test.mjs scripts/ci/github-release-asset.test.mjs scripts/versions/renovate-framework-sync.test.mjs
  ```
- In a privileged relay, every allowlisted generated file must be either regenerated and compared, or byte-identical to the base. An allowlist entry that is neither lets a PR carry an unvalidated edit through publication. Test a generated-file-only edit and an edit to an unrelated tool's lock beside a valid bump; both must be rejected with zero upstream lookups and no output.
- Locks are derived from upstream metadata (the validated asset ID and the published digest), never from PR content or supplied URLs. Publication must refuse to overwrite a PR edit to a generated file.
