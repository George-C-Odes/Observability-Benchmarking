---
description: "Django benchmark service conventions and validation"
applyTo: "services/python/**"
---

# Django Benchmark Services

- Shared behavior lives in `services/python/django/gunicorn/common/src/obbench_django_common`; the `WSGI` (gthread, platform) and `ASGI` (UvicornWorker, reactive) wrappers change only for entrypoint, Gunicorn, or settings behavior.
- Ruff for lint and format with the common `pyproject.toml`; dependencies pinned with `pip-compile`.
- Validate from `gunicorn/common`: `python -m compileall src`, `python -m ruff check .`, `python -m ruff format --check .`. For runtime wrappers, install the common package, then `python manage.py check` and `python manage.py test obbench_django_common.tests --verbosity=2`. On Windows `pyroscope-io` may need filtering; CI runs the full Linux set.
