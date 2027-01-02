# Documentation

This directory contains the source of the [documentation site](https://george-c-odes.github.io/Observability-Benchmarking/) and guides that are read on GitHub only.

## Pages of the site

| Source | Content |
|--------|---------|
| [`index.template.html`](index.template.html) | Landing page |
| [`architecture.template.md`](architecture.template.md) | Context, components, data flow, storage, and trust boundaries |
| [`benchmarking.template.md`](benchmarking.template.md) | Scope, method, tuning register, results, and limitations |
| [`adr/`](adr/index.md) | Architecture decision records in the MADR format |
| [`tools-technologies.template.md`](tools-technologies.template.md) | Frameworks, tools, and versions |
| [`getting-started.md`](getting-started.md) | Setup, profiles, services, ports, and common problems |
| [`control-plane.md`](control-plane.md) | Dashboard and orchestrator |
| [`adding-a-service.md`](adding-a-service.md) | How to add a framework |
| [`roadmap.md`](roadmap.md) | Planned work, its reasons, and what is out of scope |

## Guides on GitHub

| Guide | Content |
|-------|---------|
| [Testing](TESTING.md) | Tests and coverage thresholds |
| [Linting and code quality](LINTING_AND_CODE_QUALITY.md) | Static analysis and hosted reports |
| [Security](SECURITY.md) | Security model, scans, and reporting of vulnerabilities |
| [Structure](STRUCTURE.md) | Layout of the repository |
| [Agent implementation map](AGENT_IMPLEMENTATION_MAP.md) and [agent kit](AGENT_KIT.md) | Instructions for coding agents |

## Editing

- A page with a template is generated. Edit the `*.template.md` or `*.template.html` file, and run `node scripts/readmes/render-readmes.mjs` from the repository root.
- State a limit next to the claim that it restricts, and link a claim to its source: a decision record, a test, or a run.
- Record a change to what is measured, or how, as a decision record.
- Do not commit generated output: `docs/_site/`, `docs/.jekyll-cache/`, `docs/.sass-cache/`, and `docs/.bundle/`. `docs/Gemfile.lock` is tracked, so that builds are reproducible.

## Local development

### Toolchain

- Ruby version: `4.0.10` (pinned in `docs/.ruby-version`)
- Bundler lockfile: `docs/Gemfile.lock`
- Static site generator: Jekyll `4.4.1`

The GitHub Pages workflow also uses Bundler and Jekyll.

To preview the site locally in a way that matches GitHub Pages (including the repository baseurl):

```bash
cd docs
bundle install
bundle exec jekyll serve --port 4000 --baseurl /Observability-Benchmarking
```

On Windows, use the `ridk enable`-based flow in the Windows section below before running Bundler/Jekyll commands.

If you change `docs/Gemfile`, refresh the lockfile in a cross-platform-safe way before committing:

```bash
cd docs
bundle lock --add-platform ruby x86_64-linux x64-mingw-ucrt
bundle install
```

Then open:
- http://127.0.0.1:4000/Observability-Benchmarking/

> Tip: if you change `_config.yml` or layouts, restart `jekyll serve`.

### Checking for gem updates

To check whether newer versions of the direct dependencies exist:

```bash
cd docs
# List outdated gems (shows current, latest, and whether the Gemfile constraint allows it)
bundle outdated
```

To apply updates:

```bash
cd docs
# Update all gems within current Gemfile constraints
bundle update --all

# — or update a specific gem —
bundle update <gem-name>

# Ensure all platforms are present in the lockfile
bundle lock --add-platform ruby x86_64-linux x64-mingw-ucrt
```

If a gem's latest version is outside the current `~>` constraint (e.g. `~> 1.6.0` blocking a `1.7.0` release), edit the constraint in `docs/Gemfile` first, then run `bundle update <gem-name>`.

On Windows, run `ridk enable` before any Bundler command that may install or update gems with native extensions. Verify that MSYS2's POSIX `make` is visible before updating:

```powershell
cd docs
ridk enable
where.exe make
make --version
bundle update --all --jobs 4
bundle lock --add-platform ruby x86_64-linux x64-mingw-ucrt
bundle exec jekyll build --destination _site
```

If native gem compilation fails with `No such file or directory - make`, `ridk enable` was not active in the current shell. If it fails with `cc1.exe: fatal error: ... Permission denied` or a compiler test cannot read Ruby headers such as `ruby/config.h`, retry serially and check antivirus/Controlled Folder Access exclusions:

```powershell
ridk enable
bundle update --all --jobs 1
```

### Windows setup

Jekyll depends on gems with native C extensions (`bigdecimal`, `eventmachine`, `http_parser.rb`, `json`, `wdm`).
On Windows, the simplest reliable setup is:

1. Install a UCRT Ruby build (`RubyInstaller x64-ucrt` or Scoop Ruby)
2. Install **MSYS2** with the UCRT64 toolchain
3. Run `ridk enable` in each PowerShell session before `bundle install` / `bundle exec jekyll ...`

#### Choose a Ruby distribution

- **Preferred:** RubyInstaller x64-ucrt with the MSYS2/DevKit component enabled
- **Also works:** Scoop Ruby, as long as MSYS2 is installed and `ridk enable` is run in the current shell

#### One-time setup

```powershell
# If you use Scoop, first install Ruby and MSYS2.
# (RubyInstaller users can skip the Ruby step and use their installed Ruby directly.)
scoop install ruby msys2

# 1. Install the UCRT64 toolchain and OpenSSL dev headers
#    (UCRT64 matches Scoop Ruby's x64-mingw-ucrt platform)
msys2 -defterm -no-start -ucrt64 -shell bash -c "pacman -S --noconfirm --needed base-devel mingw-w64-ucrt-x86_64-toolchain mingw-w64-ucrt-x86_64-openssl"

# 2. Enable the Ruby/MSYS2 toolchain in the current shell
ridk enable

# 3. Verify the toolchain is available in this shell
where.exe make
gcc --version          # should show x86_64-w64-mingw32
make --version         # should show "Built for x86_64-pc-msys" (or "x86_64-pc-cygwin" on newer MSYS2)
```

> **Scoop update note:** `scoop update msys2` installs a fresh MSYS2 base into a new version folder, without the
> pacman packages installed earlier. After every MSYS2 update, re-run the step 1 toolchain command, or native gem
> builds fail with `You have to install development tools first`.

> **Antivirus note:** Some antivirus software (e.g. Windows Defender, Bitdefender)
> may block `cc1.exe` from reading temporary source files during native gem
> compilation, producing `Permission denied` errors. If this happens, add an
> exclusion for your Ruby gems directory
> (e.g. `%USERPROFILE%\scoop\persist\ruby\gems`).

#### Install gems and serve

```powershell
cd docs
ridk enable
bundle lock --add-platform ruby x86_64-linux x64-mingw-ucrt
bundle install --jobs 4
bundle exec jekyll serve --port 4000 --baseurl /Observability-Benchmarking
```

#### Build once, the same way CI does

```powershell
cd docs
ridk enable
bundle check
if ($LASTEXITCODE -ne 0) { bundle install --jobs 4 }
bundle exec jekyll build --destination _site
```

> **Tip:** `ridk enable` is the preferred per-session setup command. If you still prefer a permanent PATH-based setup, make sure both MSYS2 directories are present in your **User** `PATH`:
> - `%USERPROFILE%\scoop\apps\msys2\current\ucrt64\bin`
> - `%USERPROFILE%\scoop\apps\msys2\current\usr\bin`

### Windows troubleshooting

**`Could not find gem 'google-protobuf' with platform 'x64-mingw-ucrt'`**
— Refresh the tracked lockfile for both Windows and Linux platforms, then reinstall:

```powershell
bundle lock --add-platform ruby x86_64-linux x64-mingw-ucrt
bundle install
```

**`The compiler failed to generate an executable file` / `No such file or directory - make`**
— The MSYS2 toolchain is not enabled in the current shell. Run:

```powershell
ridk enable
where.exe make
make --version
```

If `make` is still missing, re-run the MSYS2 toolchain install command from the setup section. This is expected after
`scoop update msys2`, which replaces the toolchain packages with a fresh base install.

**`cannot load such file -- bigdecimal (LoadError)`** (or another former standard-library gem, such as `logger`)
— Since Ruby 3.4 these are bundled gems rather than default gems, so Bundler only loads them when the lockfile
includes them. Liquid 4.0.4 requires `bigdecimal`; it used to arrive transitively through `google-protobuf`, which
dropped that dependency in 4.37.0. List such gems directly in `docs/Gemfile` (as `logger` and `bigdecimal` are),
then run `bundle install`. This affects the CI build too, not only Windows.

**`'Data_Wrap_Struct' was not declared in this scope` while installing `eventmachine`**
— You are on Ruby 4.1 or later, which removed a C API that `eventmachine` 1.2.7 (a Jekyll dependency) still uses. Use the
version in `docs/.ruby-version`. `renovate.json` holds Ruby below 4.1 until
[eventmachine releases a fix](https://github.com/eventmachine/eventmachine/issues/1032). This affects the CI build too.

**`cc1.exe: fatal error: ... Permission denied`**
— Your antivirus is blocking the compiler from reading temporary source files.
Add an exclusion for your Ruby gems directory (e.g. `%USERPROFILE%\scoop\persist\ruby\gems`).

**`No rule to make target '/C/Users/.../ruby.h'` (POSIX path error)**
— You are using `mingw32-make` instead of MSYS2's POSIX `make`.
Ruby's mkmf generates Makefiles with POSIX-style paths (`/C/Users/...`) that
only the POSIX make from `usr\bin` can process. Make sure
`ridk enable` has run successfully, `%USERPROFILE%\scoop\apps\msys2\current\usr\bin` is on your PATH, and that
`make --version` shows **`Built for x86_64-pc-msys`** or, on newer MSYS2, **`x86_64-pc-cygwin`** (not `x86_64-w64-mingw32` or `Windows32`).

**`checking for -lcrypto... not found` (OpenSSL)**
— Install the OpenSSL development package:

```powershell
msys2 -defterm -no-start -ucrt64 -shell bash -c "pacman -S --noconfirm mingw-w64-ucrt-x86_64-openssl"
```

### Alternative Windows setups

If you prefer not to use Scoop + MSYS2:

1. **WSL2** — Install Ubuntu in WSL2, install Ruby, and run the docs commands from the Linux shell.
2. **RubyInstaller** — Install **RubyInstaller x64-ucrt** with the **MSYS2/DevKit** component included.

## Deployment

The workflow `.github/workflows/pages.yml` builds and deploys the site.

### Triggers

- A push to `main`
- The end of a quality workflow, to refresh the hosted reports. Runs on `main` update `/quality/`, and runs on other branches update the shared staging area `/stage/quality/`. Failed runs are also published, with their result.
- Manual dispatch

### Build
1. Checkout repository
2. Set up Ruby from the workflow pin and restore/install Bundler dependencies
3. Configure GitHub Pages
4. Build the docs site with Bundler/Jekyll from `docs/Gemfile`
5. Merge the latest live (`/quality/`) and shared staging (`/stage/quality/`) quality reports into the built site
6. Upload the Pages artifact and deploy to the GitHub Pages environment

### Hosted reports

- `/quality/`: index of the reports for `main`
- `/quality/<module>/`: one report, or a note that it is not available
- `/stage/quality/`: index of the reports for other branches

The [code quality guide](LINTING_AND_CODE_QUALITY.md) describes how the reports are generated.

## Browser security on GitHub Pages

The landing page and pages using `_layouts/default.html` share an early
Content Security Policy meta element in `_includes/security-head.html`. It
restricts resources to the site and the pinned Font Awesome stylesheet/fonts,
blocks inline executable scripts and styles, and disables forms, embedded
objects, connections and base URL changes. Navigation uses `assets/js/navigation.js`
and CSS classes; legacy entry links redirect through a head meta refresh without
JavaScript. The CDN stylesheet retains its integrity check.

The same include sets `strict-origin-when-cross-origin` as the document referrer
policy. GitHub Pages continues to supply HTTPS and HSTS.

This is document-level protection, not an HTTP response header. GitHub Pages
does not expose custom response-header configuration, and meta CSP cannot
enforce `frame-ancestors`. Aikido's missing CSP-header and anti-clickjacking
findings therefore remain unresolved. Do not add ineffective `X-Frame-Options`
or `Permissions-Policy` meta tags, or claim that this change prevents framing.

Hosted `/quality/` and `/stage/quality/` reports are separate documents assembled
after Jekyll. They do not inherit the documentation's meta policy, and this
change does not rewrite vendor reports or weaken the documentation policy to
accommodate them. GitHub-generated error pages are also outside this policy.

After changing the landing template, run `node scripts/readmes/render-readmes.mjs` from
the repository root, then build Jekyll as described above. The source policy
regressions use the locked HTML parser: first run
`npm ci --prefix scripts/pages --ignore-scripts --no-audit --no-fund`, then
`node --test scripts/pages/docs-security.test.mjs` (also
included in Workflow Quality's existing test glob). To check built output too,
set `DOCS_SITE_DIR` to the Jekyll output directory before running that command.
