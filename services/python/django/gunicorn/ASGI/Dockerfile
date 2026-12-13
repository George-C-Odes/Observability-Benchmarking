# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
ARG PYTHON_VERSION=3.13.18
ARG BASE_BUILDER=slim-bookworm
ARG VENV_PATH=/opt/venv

# ------------ BUILD STAGE -----------------------
FROM python:${PYTHON_VERSION}-${BASE_BUILDER} AS builder
# Fail a RUN pipeline when any command in it fails, not only the last one.
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ARG VENV_PATH

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    VIRTUAL_ENV=${VENV_PATH} \
    PATH=${VENV_PATH}/bin:$PATH

WORKDIR /build

# -- Third-party dependencies (layer cached until requirements.txt changes) --
# These generated locks project the central CI inventory into this build context.
COPY --link gunicorn/dependencies.lock gunicorn/build-requirements.txt gunicorn/pip-requirements.txt /build/
COPY --link gunicorn/ASGI/requirements.txt /build/django-reactive/requirements.txt
RUN python -m venv ${VENV_PATH} && python -m venv /opt/build-venv
RUN --mount=type=cache,id=django-reactive-pip-cache,target=/root/.cache/pip,sharing=locked \
    pip install --require-hashes --only-binary :all: --no-deps -r /build/pip-requirements.txt && \
    pip install --require-hashes --only-binary :all: --no-compile \
      --constraint /build/dependencies.lock -r /build/django-reactive/requirements.txt && \
    /opt/build-venv/bin/python -m pip install --require-hashes --only-binary :all: --no-deps \
      -r /build/pip-requirements.txt && \
    /opt/build-venv/bin/python -m pip install --require-hashes --only-binary :all: --no-compile \
      --constraint /build/dependencies.lock -r /build/build-requirements.txt

# -- Common shared package (layer cached until common/ changes) --------------
COPY --link gunicorn/common/ /build/django-common/
# Build trusted repository source offline using only the verified build tools.
# The build-tool virtualenv and wheel artifacts never enter the runtime image.
RUN --network=none /opt/build-venv/bin/python -m pip wheel \
      --no-cache-dir --no-deps --no-build-isolation --no-index --only-binary :all: \
      --wheel-dir /build/wheels /build/django-common && \
    sha256sum /build/wheels/*.whl | awk '{print $2 " --hash=sha256:" $1}' > /build/common-wheel.txt && \
    pip install --no-cache-dir --require-hashes --only-binary :all: --no-compile --no-deps --no-index \
      -r /build/common-wheel.txt && \
    pip check && \
    rm -rf ${VENV_PATH}/lib/python*/site-packages/pip* && \
    rm -f \
      ${VENV_PATH}/bin/activate \
      ${VENV_PATH}/bin/Activate.ps1 \
      ${VENV_PATH}/bin/activate.csh \
      ${VENV_PATH}/bin/activate.fish \
      ${VENV_PATH}/bin/django-admin \
      ${VENV_PATH}/bin/opentelemetry-bootstrap \
      ${VENV_PATH}/bin/opentelemetry-instrument \
      ${VENV_PATH}/bin/pip \
      ${VENV_PATH}/bin/pip3 \
      ${VENV_PATH}/bin/pip3.13 \
      ${VENV_PATH}/bin/sqlformat && \
    python -m compileall -q ${VENV_PATH}

# -- Application source (changes most often) ---------------------------------
COPY --link gunicorn/ASGI/hello_project/ /build/django-reactive/hello_project/
COPY --link gunicorn/ASGI/gunicorn.conf.py /build/django-reactive/gunicorn.conf.py
COPY --link gunicorn/ASGI/manage.py /build/django-reactive/manage.py

# Copy the full gunicorn tree for builder-time tests that validate both runtime
# entrypoint variants and resolve them relative to a GitHub-style workspace.
COPY --link gunicorn/ /build/services/python/django/gunicorn/

# Run shared unit tests — fail the build if any test breaks.
WORKDIR /build/django-reactive
RUN GITHUB_WORKSPACE=/build \
    OTEL_SDK_DISABLED=true \
    python manage.py test obbench_django_common.tests --verbosity=2

# ------------ RUNTIME STAGE ----------------------
FROM python:${PYTHON_VERSION}-${BASE_BUILDER}

ARG VENV_PATH

ENV DJANGO_SETTINGS_MODULE=hello_project.settings \
    HELLO_VARIANT=reactive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONUNBUFFERED=1 \
    VIRTUAL_ENV=${VENV_PATH} \
    PATH=${VENV_PATH}/bin:$PATH

RUN groupadd -g 65532 nonroot && \
    useradd -u 65532 -g 65532 -d /app -s /sbin/nologin nonroot && \
    install -d -m 0700 -o 65532 -g 65532 /app/gunicorn-control

WORKDIR /app

COPY --from=builder ${VENV_PATH}/ ${VENV_PATH}/
COPY --from=builder /build/django-reactive/hello_project/ /app/hello_project/
COPY --from=builder /build/django-reactive/gunicorn.conf.py /app/gunicorn.conf.py
COPY --from=builder /build/django-reactive/manage.py /app/manage.py

RUN python -m compileall -q /app

# The nonroot account created above, by number so a runtime can verify it is not root.
USER 65532:65532

EXPOSE 8080

ENTRYPOINT ["gunicorn", \
    "hello_project.asgi:application", \
    "--config", "gunicorn.conf.py"]