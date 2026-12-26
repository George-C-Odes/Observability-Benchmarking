param(
    [Parameter(Mandatory)]
    [ValidateSet('Install', 'InstallDjango', 'LintDjangoCode', 'LintDjangoFormat', 'Upgrade', 'UpgradeDjango')]
    [string]$Action,
    # Upgrade only: the newest release of each exact pin must be this old, like Renovate's PyPI minimumReleaseAge.
    [ValidateRange(0, 365)]
    [int]$MinReleaseAgeDays = 2
)

$ErrorActionPreference = 'Stop'
# Check native exit codes explicitly, independent of the caller's preferences.
$PSNativeCommandUseErrorActionPreference = $false
$resultCode = 1

function Invoke-CheckedCommand {
    param([string]$Executable, [string[]]$Arguments)

    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        $script:resultCode = $LASTEXITCODE
        throw "$Executable failed with exit code $LASTEXITCODE."
    }
}

# compose/.env is the Python source of truth (also synced into setup-python and the Dockerfiles' base).
function Get-PythonVersion {
    $match = Select-String -Path 'compose/.env' -Pattern '^PYTHON_VERSION:\s*(\d+\.\d+\.\d+)\s*$' | Select-Object -First 1
    if (-not $match) { throw 'compose/.env must define PYTHON_VERSION as a stable X.Y.Z release.' }
    return $match.Matches[0].Groups[1].Value
}

# The active virtualenv, otherwise the repository .venv that the shared run configurations use. Never a global
# interpreter: that pollutes it, and Scoop's linked Scripts folder makes pip's own upgrade fail.
function Get-HostPython {
    $venv = Join-Path $PWD.Path ($IsWindows ? '.venv/Scripts/python.exe' : '.venv/bin/python')
    foreach ($candidate in 'python', $venv) {
        if (-not (Get-Command $candidate -ErrorAction SilentlyContinue)) { continue }
        # On Linux a .venv that lost its pyvenv.cfg still starts, but as the global interpreter.
        & $candidate -c 'import sys; sys.exit(0 if sys.prefix != sys.base_prefix else 1)' 2>$null
        if ($LASTEXITCODE -eq 0) { return $candidate }
    }
    throw 'No active virtualenv and no usable .venv in the repository. Create it with: python -m venv --clear .venv'
}

function Assert-HostPython {
    param([string]$Version)

    $minor = ($Version -split '\.')[0..1] -join '.'
    $check = "import sys; print(sys.executable, sys.version); sys.exit(0 if '%d.%d' % sys.version_info[:2] == '$minor' else 'Python $minor is required. Deactivate any active virtualenv first, then recreate this one with that Python: python -m venv --clear ' + chr(34) + sys.prefix + chr(34))"
    Invoke-CheckedCommand $hostPython @('-c', $check)
}

function Install-HashedPip {
    Write-Host 'Installing the hash-verified pip pinned in pip.in...'
    Invoke-CheckedCommand $hostPython @(
        '-m', 'pip', 'install', '--upgrade', '--require-hashes', '--only-binary=:all:', '--no-deps',
        '--constraint', '.github/requirements/pip.in', '--requirement', '.github/requirements/pip.txt'
    )
}

Push-Location (Join-Path $PSScriptRoot '../..')
try {
    $pythonVersion = Get-PythonVersion
    if ($Action -eq 'Install') {
        $hostPython = Get-HostPython
        Assert-HostPython $pythonVersion
        Install-HashedPip
        $windowsOnly = $IsWindows ? @('--requirement', '.github/requirements/windows.in') : @()
        Invoke-CheckedCommand $hostPython (@(
            '-m', 'pip', 'install', '--require-hashes', '--only-binary=:all:',
            '--constraint', '.github/requirements/lock-compiler.in', '--requirement', '.github/requirements/lock-compiler.txt'
        ) + $windowsOnly)
        Invoke-CheckedCommand $hostPython @(
            '-m', 'pip', 'install', '--require-hashes', '--only-binary=:all:',
            '--constraint', '.github/requirements/python-ci.txt',
            '--requirement', '.github/requirements/build.in', '--requirement', '.github/requirements/coverage.in',
            '--requirement', '.github/requirements/qodana.in'
        )
        Invoke-CheckedCommand $hostPython @('-m', 'pip', 'check')
    } elseif ($Action -eq 'InstallDjango') {
        $hostPython = Get-HostPython
        Assert-HostPython $pythonVersion
        Install-HashedPip
        # Exact pins from both runtime locks, without Pyroscope (no Windows wheels). Not hash-checked: host
        # platforms add packages the Linux inventory lacks (Django's tzdata on Windows).
        $root = 'services/python/django/gunicorn'
        $requirements = New-TemporaryFile
        try {
            Get-Content "$root/WSGI/requirements.txt", "$root/ASGI/requirements.txt" |
                Where-Object { $_ -notmatch 'pyroscope' } | Set-Content $requirements.FullName
            Invoke-CheckedCommand $hostPython @(
                '-m', 'pip', 'install', '--editable', "$root/common", '--requirement', $requirements.FullName,
                '--requirement', "$root/WSGI/requirements-dev.txt", '--requirement', "$root/ASGI/requirements-dev.txt"
            )
        } finally {
            Remove-Item $requirements.FullName -Force -ErrorAction SilentlyContinue
        }
        Invoke-CheckedCommand $hostPython @('-m', 'pip', 'check')
    } elseif ($Action -like 'LintDjango*') {
        $hostPython = Get-HostPython
        $ruff = $Action -eq 'LintDjangoCode' ? @('check') : @('format', '--check')
        $sources = 'common', 'WSGI', 'ASGI' | ForEach-Object { "services/python/django/gunicorn/$_" }
        Invoke-CheckedCommand $hostPython (@('-m', 'ruff') + $ruff + $sources)
    } else {
        # Bash code is a single Docker argument; only the required trees are mounted.
        $bootstrap = @'
set -euo pipefail
install_compiler() {
  echo 'Installing the hash-verified pip pinned in pip.in and the compiler lock...'
  python -m pip install --upgrade --require-hashes --only-binary=:all: --no-deps --requirement .github/requirements/pip.in
  # lock-only drops the lock-compiler.in constraint: an Upgrade stopped between bump_pins.py and the relock
  # leaves that input ahead of its lock, and the hash-locked lock alone is still a consistent compiler.
  local constraint=(--constraint .github/requirements/lock-compiler.in)
  if [ "${1:-}" = lock-only ]; then constraint=(); fi
  python -m pip install --require-hashes --only-binary=:all: "${constraint[@]}" --requirement .github/requirements/lock-compiler.txt
  python -m pip --version
}

'@
        if ($Action -eq 'Upgrade') {
            # pip-compile --upgrade keeps == pins, so first move the exact pins in pip.in, lock-compiler.in, build.in,
            # coverage.in, qodana.in and windows.in to their newest aged release. Then refresh the compiler lock, reinstall the
            # moved installer and compiler, and regenerate the inventories with them.
            # The first install uses the lock alone, so rerunning Upgrade recovers from an interrupted run.
            $containerCommand = $bootstrap + @"
install_compiler lock-only
python .github/requirements/bump_pins.py --min-age-days $MinReleaseAgeDays
python -m piptools compile --generate-hashes --allow-unsafe --strip-extras --pip-args='--only-binary :all:' \
  --output-file=.github/requirements/lock-compiler.txt .github/requirements/lock-compiler.in --upgrade
install_compiler
bash .github/requirements/update-lock.sh --upgrade

"@
        } else {
            # Same invocation as runtimeLockCompileArgs in scripts/versions/python-lock-relay.mjs, plus --upgrade
            # (omitted from the header). Linux output keeps the committed form the Renovate relay reproduces.
            $containerCommand = $bootstrap + @'
install_compiler
for variant in WSGI ASGI; do
  python -m piptools compile --upgrade --strip-extras --pip-args='--only-binary :all:' \
    --output-file="services/python/django/gunicorn/$variant/requirements.txt" \
    "services/python/django/gunicorn/$variant/requirements.in"
done
bash .github/requirements/update-lock.sh
'@
        }
        # Same base as the Django Dockerfiles, so locks resolve for the Python patch release CI and images use.
        $image = "python:$pythonVersion-slim-bookworm"
        Write-Host "Compiling in $image..."
        Invoke-CheckedCommand docker @(
            'run', '--rm',
            '--env', 'PIP_ROOT_USER_ACTION=ignore', '--env', 'PIP_DISABLE_PIP_VERSION_CHECK=1',
            # Reuse downloaded wheels and pip-tools' resolver cache across runs; every install still checks hashes.
            '--mount', 'type=volume,source=obbench-python-ci-cache,target=/root/.cache',
            '--mount', "type=bind,source=$($PWD.Path)/.github/requirements,target=/workspace/.github/requirements",
            '--mount', "type=bind,source=$($PWD.Path)/services/python/django/gunicorn,target=/workspace/services/python/django/gunicorn",
            '--workdir', '/workspace', $image, 'bash', '-c',
            $containerCommand.Replace("`r`n", "`n")
        )
        if ($Action -eq 'UpgradeDjango') {
            # Generated docs render {{CACHETOOLS_VERSION}} and {{GUNICORN_VERSION}} from the ASGI lock. Re-render them on
            # the host, as the Renovate python-lock relay does, so Framework Version Consistency stays green.
            if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
                throw 'Locks were updated, but Node.js is needed to re-render the docs: run node scripts/versions/sync-framework-versions.mjs'
            }
            Invoke-CheckedCommand node @('scripts/versions/sync-framework-versions.mjs')
            Invoke-CheckedCommand node @('scripts/versions/sync-framework-versions.mjs', '--check')
        }
    }
    $resultCode = 0
} finally {
    Pop-Location
    $global:LASTEXITCODE = $resultCode
    Write-Host "Python CI $Action finished with exit code $resultCode."
}

# No exit here: IntelliJ starts pwsh with -NoExit so results remain visible.
