<!-- Generated from `services/python/django/gunicorn/WSGI/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/python/django/gunicorn/WSGI/README.md` directly. -->

# Django platform service

Django on WSGI, served by Gunicorn {{GUNICORN_VERSION}} with `gthread` workers. Each worker process has a pool of platform threads. Compose publishes the service as `django-platform` on port `9090`.

## Module layout

- `services/python/django/gunicorn/common` — shared application, cache, observability, and tests
- `services/python/django/gunicorn/WSGI` — the platform service (settings, WSGI, Gunicorn, Dockerfile)

## Endpoint

| Method | Path              | Response                                    |
|--------|-------------------|---------------------------------------------|
| `GET`  | `/hello/platform` | `"Hello from Django platform REST value-1"` |

Health probes:

- `/healthz`
- `/readyz`
- `/livez`

## Runtime model

- Django {{DJANGO_VERSION}} on WSGI
- Gunicorn `gthread`
- Preloaded 50,000-entry shared cache via copy-on-write
- OpenTelemetry SDK initialized per worker after fork

## Settings

The [tuning register](../../../../../docs/benchmarking.md#tuning-register) gives the reason for the number of workers and threads:

- `DJANGO_PLATFORM_WORKERS`
- `DJANGO_PLATFORM_THREADS`
- `DJANGO_PLATFORM_BACKLOG`
- `DJANGO_PLATFORM_REUSE_PORT`

## Local quality gates

The module runs the shared test suite `obbench_django_common.tests` from
`services/python/django/gunicorn/common`. Run the checks of `common` once before
those of the module.

```powershell
cd ../common
python -m compileall src
python -m ruff check .

cd ../WSGI
python -m pip install ../common -r requirements.txt -r requirements-dev.txt
python -m compileall manage.py hello_project gunicorn.conf.py
python -m ruff check .
python manage.py check
$env:OTEL_SDK_DISABLED="true"
python manage.py test obbench_django_common.tests --verbosity=2
```

## Running locally in IntelliJ IDEA

> **Prerequisite:** create the project virtualenv and configure the Python interpreter as
> described in `services/python/django/README.md` → *Local development (IntelliJ IDEA)*.

Use the **Django Platform** run configuration (`.run/Django Platform.run.xml`):

- **Script:** `services/python/django/gunicorn/WSGI/manage.py`
- **Parameters:** `runserver`
- **Environment:** `HELLO_VARIANT=platform`, `PYTHONUNBUFFERED=1`
- **Working directory:** `services/python/django/gunicorn/WSGI`

Select **Django Platform** from the Run dropdown and run it.
The development server starts on `http://127.0.0.1:8000/hello/platform`.

## Docker build

```powershell
docker buildx build `
  -f services/python/django/gunicorn/WSGI/Dockerfile `
  -t {{DJANGO_PLATFORM_IMAGE}} `
  --build-arg PYTHON_VERSION={{PYTHON_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{DJANGO_PLATFORM_IMAGE}} `
  --load `
  services/python/django
```
