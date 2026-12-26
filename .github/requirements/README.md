# Python CI dependency hashes

`python-ci.in` collects the existing Django runtime and development requirements,
plus the coverage and local build tools defined here. `python-ci.txt` is the single
generated hash inventory used by the shared `install-python-dependencies` action
and projected into the Django Docker build context.
The action passes this lock as a constraint file, so each job installs only its
selected requirements. A missing hash or conflicting pin fails the install.

`pip.in` and its generated `pip.txt` pin and hash the installer itself. The shared
script installs this verified wheel first because Qodana's bundled pip 24.0 does
not apply hashes from constraint files correctly. This small bootstrap lock
gives Actions and Qodana the same pip behavior without an unpinned upgrade.
The bootstrap also constrains that install with `pip.in`, so a changed pip pin
cannot silently use an outdated bootstrap lock.

`lock-compiler.in` and its generated `lock-compiler.txt` independently pin and hash
the pip-tools release pinned there and its complete compiler dependency set. Framework Version Sync
installs this wheel-only lock from the trusted base revision before regeneration;
no unpinned compiler dependencies run in the job that later receives the publication token.
The compiler lock is not part of the Django runtime inventory or its Docker projections.

`windows.in` pins and hashes the packages that the compiler needs only on Windows (`colorama`). The locks are
compiled on Linux, so they leave such packages out. Only `[install] Python CI` uses it, and only on Windows.

| Workflow/job          | Selected requirements                                                      |
|-----------------------|----------------------------------------------------------------------------|
| Snyk                  | Both runtime variants                                                      |
| Django common quality | Both development inputs select the same Ruff pin, installed once           |
| Django coverage       | Selected runtime requirements, coverage, local build tools (no Ruff)        |
| Django Qodana         | Both runtime variants excluding Pyroscope, local build tools, `qodana.in`  |

The Python version default in `setup-python/action.yml` is synchronized from
`PYTHON_VERSION` in `compose/.env`. Both Django
workflows include the shared action and requirements directory in their path
filters, and all consumers include the lock in their pip cache keys.

The single Django common quality job lints and formats common, WSGI and ASGI
sources using their own Ruff configurations; it also checks CI helpers. It does
not install Django or build the common package. The two coverage jobs each install
only their runtime, the common package and coverage tooling. Django's default test
runner performs system checks during those coverage runs.

Pip cache keys name the consumed bootstrap/hash locks and selected requirement
inputs explicitly. Documentation, compiler-only and workflow-validator requirements
no longer invalidate Django or Snyk pip caches. Caches contain downloaded package
artifacts; isolated jobs still install their own environments.

The shared install action enforces hashes and wheels for third-party packages.
The checked-out common package is installed separately from local source, using
the hash-verified build tools with `--no-deps --no-build-isolation --no-index`.
This permits the intended local build without downloading additional build
dependencies. Workflow steps do not upgrade pip independently.

## Regenerate or upgrade the locks

**Django/Gunicorn framework updates:** change `DJANGO_VERSION` or `GUNICORN_VERSION` in `compose/.env`, then run
`node scripts/versions/sync-framework-versions.mjs` in the Linux compiler environment described below.
It synchronizes the exact Django and Gunicorn pins in both runtime inputs, regenerates the runtime resolutions, and invokes
`update-lock.sh` for the verified CI inventory and Docker projections. Renovate follows this same
source-of-truth flow; do not independently upgrade Django or Gunicorn in generated requirements or hashes.
Use `node scripts/versions/sync-framework-versions.mjs --check` to check the complete version contract.

**Ruff updates** start with `RUFF_VERSION` in `compose/.env`. Framework Version Sync updates both Django
development inputs, regenerates the Ruff hashes in `python-ci.txt`, and renders `README.md` and
`docs/tools-technologies.md` on the Renovate PR. For local updates, run
`node scripts/versions/sync-framework-versions.mjs` in the Linux compiler environment below.

**Other runtime dependency updates** (cachetools, grpcio, OpenTelemetry and so on): Renovate's `python-lock`
PRs edit the runtime `requirements.txt` pins, and Framework Version Sync reproduces them with the trusted compiler,
regenerates the hash inventory and Docker projections, and re-renders the docs on the same PR. If trusted
regeneration differs from Renovate's edit, the sync fails. To recover, install the compiler as shown below, then
recompile each changed runtime lock exactly as the relay does (`runtimeLockCompileArgs` in
`scripts/versions/python-lock-relay.mjs`), with one `--upgrade-package` selector per bumped pin, and only then
run `update-lock.sh`:

```bash
python -m piptools compile --strip-extras --upgrade-package cachetools==8.0.3 \
  --pip-args="--only-binary :all:" \
  --output-file=services/python/django/gunicorn/WSGI/requirements.txt \
  services/python/django/gunicorn/WSGI/requirements.in   # repeat for ASGI if it changed
bash .github/requirements/update-lock.sh
```

Compile on Linux: the committed runtime locks are that command's Linux output (its header and the
`--only-binary :all:` option line, without Windows-only packages such as Django's `tzdata`), so a lock
compiled elsewhere cannot match the relay's regeneration. Do not run plain `pip-compile` on Windows; use
**`[upgrade] Django G`** (`python-ci.ps1 -Action UpgradeDjango`), which compiles in the Linux container and then runs
`node scripts/versions/sync-framework-versions.mjs` on the host to re-render `{{CACHETOOLS_VERSION}}` and the other
lock-derived docs. After a manual `pip-compile`, run that sync yourself.

After changing runtime/development pins, `build.in`, `coverage.in`, `qodana.in`, or `pip.in`,
regenerate both locks from the repository root on Linux with the Python minor of
`PYTHON_VERSION` in `compose/.env` (pip-compile records it in each lock's header) and the pip-tools release from
`lock-compiler.in`.
Use a virtualenv for the compiler:

```bash
python3 -m venv .venv-python-ci   # python3 must be PYTHON_VERSION's minor
source .venv-python-ci/bin/activate
python -m pip install --require-hashes --only-binary=:all: \
  --requirement .github/requirements/lock-compiler.txt \
  --constraint .github/requirements/lock-compiler.in
bash .github/requirements/update-lock.sh
```

`update-lock.sh` first installs the pip release hash-pinned in `pip.in`, then
compiles both inventories and refreshes the Docker projections. Using the input
for this bootstrap permits regeneration when the generated `pip.txt` is stale.

To refresh the compiler itself, change `lock-compiler.in` if needed and run the
following in a trusted Linux compiler environment. Review and commit both files;
automatic Django/Gunicorn updates intentionally leave this bootstrap lock unchanged.

```bash
python -m piptools compile --generate-hashes --allow-unsafe --strip-extras \
  --pip-args="--only-binary :all:" \
  --output-file=.github/requirements/lock-compiler.txt \
  .github/requirements/lock-compiler.in --upgrade
```

Runtime requirements headers retain pip-tools' actual compile command, allowing
dependency-only changes to be recompiled even when `DJANGO_VERSION` is unchanged.
`update-lock.sh` records its own command for the central hash inventories.

To refresh all versions allowed by the inputs, pass `--upgrade`:

```bash
bash .github/requirements/update-lock.sh --upgrade
```

This writes `pip.txt` and `python-ci.txt`, then regenerates the Docker-context
`gunicorn/dependencies.lock`, `gunicorn/build-requirements.txt`, and
`gunicorn/pip-requirements.txt` using the standard-library `sync_build_locks.py`.
The projection includes only runtime and local build dependencies, never Ruff,
coverage, or Qodana-only tooling. Docker installs only the selected variant's
requirements, constrained by these hashes, and bootstraps the same verified pip.
`--upgrade` does not loosen explicit
`==` pins: change the corresponding inputs first. **`[upgrade] Python CI`** does this for the exact pins in
`pip.in`, `lock-compiler.in`, `build.in`, `coverage.in`, `qodana.in`, and `windows.in` (see below). When upgrading Django, regenerate
its runtime/development requirements before regenerating the CI inventory.

Existing runtime pins remain the installation contract; Django and Gunicorn framework pins are relayed
from `compose/.env`, and the hash inventory does not replace those files. Keep generated hashes out of the runtime requirements so
local development can continue installing them alongside the repository package.
Review and commit the changed inputs, CI locks, and Docker projections together.

To refresh only the Docker projections from an already-current CI inventory:

```bash
python services/python/django/gunicorn/sync_build_locks.py
python services/python/django/gunicorn/sync_build_locks.py --check
```

The Django quality workflow checks projection freshness and runs its unit tests.
Docker builds intentionally fail on conflicting pins, missing hashes, or missing
target-platform wheels; there is no fallback to third-party source builds. Local
common-package wheels are built offline in a separate build-tool virtualenv and
hash-checked before installation; that virtualenv is not copied to runtime images.

## IntelliJ run configurations (Windows / PowerShell)

The shared configurations in `.run/` use `pwsh` and `$PROJECT_DIR$` as the working
directory, following the existing Django install/upgrade naming convention:

| Configuration                                                           | Purpose                                                                                                                                  | Prerequisites                                                                  |
|-------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------|
| [`[install] Python CI`](../../.run/%5Binstall%5D%20Python%20CI.run.xml) | Install hash-verified pip, the compiler lock (pip-tools and its dependencies, plus `windows.in` on Windows), and the tools from `build.in`, `coverage.in`, and `qodana.in`; finish with `pip check`. | PowerShell 7 and Python of the `PYTHON_VERSION` minor in the active virtualenv or the repository's `.venv`. |
| [`[install] Django G`](../../.run/%5Binstall%5D%20Django%20G.run.xml) | Install hash-verified pip, both runtime locks' exact pins except Pyroscope (no Windows wheels), the editable common package, and the Ruff pin from `requirements-dev.txt` used by the `[lint] Django G` configurations; finish with `pip check`. | Same as `[install] Python CI`. |
| [`[upgrade] Python CI`](../../.run/%5Bupgrade%5D%20Python%20CI.run.xml) | In a disposable Linux `python:<PYTHON_VERSION>-slim-bookworm` container (the Django Dockerfiles' base), move the exact pins in `pip.in`, `lock-compiler.in`, `build.in`, `coverage.in`, `qodana.in`, and `windows.in` to their newest release at least two days old (`bump_pins.py`), refresh `lock-compiler.txt`, reinstall the moved pip and compiler, then regenerate both locks with `update-lock.sh --upgrade`. | PowerShell 7 and a running Docker daemon configured for Linux containers. |
| [`[upgrade] Django G`](../../.run/%5Bupgrade%5D%20Django%20G.run.xml) | Upgrade the WSGI and ASGI runtime locks within their `requirements.in` ranges in the same container, using the relay's `runtimeLockCompileArgs` invocation plus `--upgrade`, then run `update-lock.sh` for the hash inventory and Docker projections. | Same as `[upgrade] Python CI`. |

These configurations run `.github/requirements/python-ci.ps1` as a script file in a
dedicated PowerShell process with `-NoProfile -NoExit -File`, with **Execute in terminal**
enabled. Running the script file, rather than inline script text, avoids the Shell
Script plugin's Bash-style escaping of inline commands.
Keep the interpreter as `pwsh` (resolved from `PATH`), rather than a project-relative
path into `Program Files`. Do not add quotes or backslash escapes to the interpreter field.
The script contains no `exit` statement, so the session stays open after success
or failure. It prints the operation's exit code and retains it in `$LASTEXITCODE`;
type `exit` when finished reviewing the output. Errors stop subsequent steps.
The session remains active until you close it, even after the operation completes.
If an existing IDE configuration still shows inline script text, reopen
**Run | Edit Configurations** and select the shared configuration's script file.
Confirm **Script options** is `-Action Install`, `-Action InstallDjango`, `-Action Upgrade` or `-Action UpgradeDjango` as appropriate
(`LintDjangoCode` and `LintDjangoFormat` for the `[lint] Django G` configurations, which run Ruff in the same virtualenv);
without this option PowerShell prompts for the mandatory action.
The Debian-based upgrade image provides Bash; the Alpine image does not include it.

Every operation explicitly upgrades to the hash-verified pip pinned in `pip.in` before installing
anything else. The container bootstraps from `pip.in`, and `update-lock.sh` also
performs that bootstrap when invoked directly.

Both install configurations print the interpreter path and version, reject a Python
minor other than `PYTHON_VERSION`'s in `compose/.env`, and install into the active virtualenv or, without
one, the repository's `.venv`. They stop when neither exists and never use a global interpreter. Neither regenerates locks.
`[install] Python CI` does not install Django or Pyroscope. `[install] Django G` installs the runtime
pins without hash checking, because host platforms add packages the Linux inventory lacks (Django's
`tzdata` on Windows); the exact pins still come from the locks. The upgrade configurations read
`PYTHON_VERSION` from `compose/.env` for the container image, so locks resolve for the patch
release CI and the images use, and silence pip's root-user and version-check notices. The upgrade configuration
bind-mounts only `.github/requirements` and `services/python/django/gunicorn`, so
the generated files are written back to the repository without exposing host Git metadata;
it does not install anything into the host Python environment. Linux compilation
is required for the full inventory, including Pyroscope; Git Bash with a Windows
Python interpreter is not a substitute.

`[upgrade] Python CI` bumps pins with `bump_pins.py`, which asks pip for each package's newest wheel uploaded at
least `-MinReleaseAgeDays` days ago (default 2, matching Renovate's PyPI `minimumReleaseAge`; `0` disables the
wait) and never moves a pin backwards. It rewrites the wheel hash in `pip.in` and `windows.in` with the version, so both stay
hash-checked. Django, Gunicorn, and Ruff are not touched: they follow `compose/.env`. Transitive dependencies
resolved by `--upgrade` have no release-age wait. Review the moved pins in the diff before committing, as with
any Renovate PR; an input comment that names a version (such as `qodana.in`'s) may need a manual edit. If a run
stops before the compiler relock, run Upgrade again: its first install uses the hash-locked `lock-compiler.txt`
alone, so a moved `lock-compiler.in` pin does not block it.

```powershell
pwsh -NoProfile -NoExit -File .github/requirements/python-ci.ps1 -Action Upgrade -MinReleaseAgeDays 7
```

Both upgrade configurations keep pip's and pip-tools' caches in the Docker volume `obbench-python-ci-cache`, so
repeat runs reuse downloaded wheels; installs still verify every hash. Remove it with
`docker volume rm obbench-python-ci-cache` to start clean.

After changing source pins, run **`[upgrade] Python CI`**, then
**`[install] Python CI`** to install the updated auxiliary tools locally. The exact
same upgrade can be run from PowerShell at the repository root:

```powershell
pwsh -NoProfile -NoExit -File .github/requirements/python-ci.ps1 -Action Upgrade
```

When entering an absolute executable path manually in a PowerShell terminal, use
the call operator and quote the path:

```powershell
& 'C:\Program Files\PowerShell\7\pwsh.exe' -NoProfile -NoExit -File '.github/requirements/python-ci.ps1' -Action Upgrade
```

## Exercise the shared CI installer

To exercise the shared installer from the repository root in a clean Linux
virtualenv on the Python minor of `PYTHON_VERSION`:

```bash
export REQUIREMENTS=$'services/python/django/gunicorn/WSGI/requirements.txt\nservices/python/django/gunicorn/WSGI/requirements-dev.txt\n.github/requirements/coverage.in'
export LOCAL_PROJECT=services/python/django/gunicorn/common
export EDITABLE=true
bash .github/actions/install-python-dependencies/install.sh
```

Go, Java, and Next.js coverage workflows use Python's standard library only;
they have no pip dependencies to lock. CodeQL analyzes Python without a Python
dependency-install step.

The Qodana bootstrap uses the same installer and hash inventory through read-only
mounts at `/opt/python-ci/installer` and `/opt/python-ci/requirements`. The installer
accepts `PYTHON_COMMAND` and `PYTHON_CI_REQUIREMENTS_DIR` for this container; normal
Actions consumers retain their defaults. Qodana filters Pyroscope packages and
sets `PIP_IGNORE_REQUIRES_PYTHON=1` only for import analysis with its older Python.
The common package is built from a temporary copy, leaving the checkout clean.
See `services/python/django/README.md` for local container commands including the
required mounts. Missing shared assets fail the bootstrap; there is no unhashed
fallback.

The unmodified Qodana 2026.2 image also bundles `virtualenv` requiring
`platformdirs>=4.4,<5` alongside `platformdirs==3.10.0`. `qodana.in` pins a
compatible wheel in the shared inventory so `pip check` remains enabled. The updated
image also bundles `pipenv==2026.10.6`, which requires `virtualenv>=21.14.9`,
alongside `virtualenv==21.14.6`; the same input pins `virtualenv>=21.14.13`
to repair that mismatch through the hash-verified installer and include the fixes for
[GHSA-cx6f-vjhg-g3cc](https://github.com/advisories/GHSA-cx6f-vjhg-g3cc) and
[GHSA-4f8h-vr72-p32c](https://github.com/advisories/GHSA-4f8h-vr72-p32c). This
analyzer-only input is not installed by the Django test or Snyk jobs.
