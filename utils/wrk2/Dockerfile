# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# --- Stage 1: Build wrk2 ------------------------------------------------------
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS builder

# Toolchain + dependencies for building wrk2.
# wrk2 compiles from source, so it needs Alpine packages. Alpine keeps only the
# newest build of each package in a branch, so exact versions would break every
# rebuild after a security update; the digest-pinned base fixes the branch.
# hadolint ignore=DL3018
RUN apk add --no-cache \
    build-base \
    git \
    luajit \
    luajit-dev \
    openssl-dev \
    zlib-dev

# Pin the source by commit: a tag or branch can be moved, a commit ID cannot.
# This commit is the tag build-2026-01-14.
ARG WRK2_REPO="https://github.com/George-C-Odes/wrk2.git"
ARG WRK2_COMMIT="932e1bc71391f81b07620b6387ac898f33b325ae"

WORKDIR /wrk2

RUN set -eux; \
    git init -q .; \
    git fetch -q --depth 1 "${WRK2_REPO}" "${WRK2_COMMIT}"; \
    git -c advice.detachedHead=false checkout -q FETCH_HEAD

# Build bytecode.o using system luajit, then compile/link against system LuaJIT.
# Keep the bundled headers: they are ABI-compatible with the system library and
# define luaL_reg, which the source uses and Alpine's newer headers dropped.
# Alpine's compiler already defaults to PIE, full RELRO and stack protection.
# CFLAGS, INCLUDES and LIBS are flag lists; split them into separate compiler arguments.
# hadolint ignore=SC2086
RUN set -eux; \
    CFLAGS="-std=c99 -Wall -O2 -D_REENTRANT -D_POSIX_C_SOURCE=200809L -D_BSD_SOURCE"; \
    INCLUDES="-Ideps/luajit/src -Isrc"; \
    LIBS="-lluajit-5.1 -lpthread -lm -lcrypto -lssl -ldl -lz"; \
    mkdir -p obj; \
    luajit -b /wrk2/src/wrk.lua /wrk2/obj/bytecode.o; \
    compile() { cc $CFLAGS $INCLUDES -c -o "obj/$1.o" "src/$1.c"; }; \
    compile wrk; \
    compile net; \
    compile ssl; \
    compile aprintf; \
    compile stats; \
    compile script; \
    compile units; \
    compile ae; \
    compile zmalloc; \
    compile http_parser; \
    compile tinymt64; \
    compile hdr_histogram; \
    cc -o wrk obj/*.o $LIBS; \
    strip wrk

# --- Stage 2: Minimal runtime -------------------------------------------------
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS runtime

# Runtime libraries for the wrk2 binary built above. Versions follow the
# digest-pinned base branch for the reason given in the builder stage.
# hadolint ignore=DL3018
RUN apk add --no-cache \
    bash \
    busybox-extras \
    luajit \
    libssl3 \
    libcrypto3 \
    tzdata

# Default timezone (can be overridden by env TZ at runtime)
ENV TZ="UTC"

# Ensure /etc/localtime and /etc/timezone match TZ (Alpine doesn't do this automatically)
RUN set -eux; \
    if [ -f "/usr/share/zoneinfo/${TZ}" ]; then \
      ln -snf "/usr/share/zoneinfo/${TZ}" /etc/localtime; \
      echo "${TZ}" > /etc/timezone; \
    fi

# Create a dedicated writable output directory for benchmarks.
ENV WRK_BENCH_DIR=/benchmarks

# Create the runtime user before the scripts are copied, so editing a script does
# not rerun this step. Keep the IDs above the system range (100-999):
# Alpine package scripts allocate from it, so a fixed ID there can already be
# taken. A busybox upgrade creates klogd as 100:101, for example.
RUN addgroup -S -g 65532 wrk2 \
    && adduser -S -D -H -h /nonexistent -s /sbin/nologin -u 65532 -G wrk2 wrk2 \
    && mkdir -p "$WRK_BENCH_DIR" \
    && chown wrk2:wrk2 "$WRK_BENCH_DIR" /etc/timezone \
    && chmod 0775 "$WRK_BENCH_DIR"

# wrk2 readiness endpoint (/ready)
EXPOSE 3003

WORKDIR /wrk2

# Make `require("wrk")` work (the binary does `wrk = require "wrk"`).
ENV LUA_PATH="/wrk2/?.lua;/wrk2/scripts/?.lua;;"

COPY --from=builder /wrk2/wrk /wrk2/wrk
COPY --from=builder /wrk2/scripts /wrk2/scripts
COPY --from=builder /wrk2/src/wrk.lua /wrk2/wrk.lua

# Container scripts: root-owned, so the runtime user can run but not change them
COPY --chmod=0755 script /script

# Normalize Windows CRLF -> LF
RUN find /script -type f -name '*.sh' -exec sed -i 's/\r$//' {} +

# Script working directory (contains only the benchmark/ready scripts)
WORKDIR /script

# Default: auto-run benchmarks on container start (set WRK_AUTORUN=false to only keep readiness + exec)
ENV WRK_AUTORUN=true

# Default user (can be overridden in compose to match host UID/GID for bind mounts)
USER 65532:65532

ENTRYPOINT ["/script/entrypoint.sh"]
