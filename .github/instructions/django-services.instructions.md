---
description: "Django benchmark service conventions and validation"
applyTo: "services/python/**"
---

# Django Benchmark Services

- Start with `services/python/django/README.md`. Parity rules: `benchmark-services.instructions.md`.
- Shared behavior lives in `gunicorn/common/src/obbench_django_common`; the `WSGI` (gthread, platform) and `ASGI` (UvicornWorker, reactive) wrappers change only for entrypoint, Gunicorn, or settings behavior.
- Ruff for lint and format with the common `pyproject.toml`; dependencies pinned with `pip-compile`.

## Validate

From `services/python/django/gunicorn/common`:

```bash
python -m compileall src
python -m ruff check .
python -m ruff format --check .
```

For a runtime wrapper, install the common package and that module's requirements, then run `python manage.py check` and `python manage.py test obbench_django_common.tests --verbosity=2`. On Windows `pyroscope-io` may need filtering; CI runs the full Linux set.
