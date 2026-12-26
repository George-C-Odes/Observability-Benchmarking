# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
ARG IMAGE_BUILDER=maven:3.10.3-eclipse-temurin-25-noble@sha256:368e0d0a7af93e9e47ee63b22111597e2c884523b01984005ff02af95c0bd015
ARG IMAGE_DOCKER_CLI=docker:29.10.1-cli-alpine3.24@sha256:4e60c31615e83523afbb59773b25d055c0da9edcd5f80a4c6a6eebad49de1a25
ARG IMAGE_RUNTIME=gcr.io/distroless/base-debian13:nonroot@sha256:90ec1ffea069bc956aefca8e868eaf22db7126950e25fc63913c07a5c518ec75
ARG JAVA_RELEASE=25
#ARG IMAGE_RUNTIME=amazoncorretto:25
## amazoncorretto includes curl for troubleshooting
# ------------ BUILD STAGE -----------------------
FROM ${IMAGE_BUILDER} AS builder
ARG BUILD_UID=1000
ARG BUILD_GID=1000
ARG JAVA_RELEASE
ENV JAVA_TOOL_OPTIONS="--sun-misc-unsafe-memory-access=allow"
ENV LANGUAGE='en_US:en'
ENV QUARKUS_NATIVE_ENABLED=false
ENV HOME=/home/maven
ENV MAVEN_REPO=/home/maven/.m2/repository
ENV MAVEN_OPTS="-Duser.home=${HOME} -Dmaven.repo.local=${MAVEN_REPO} -Dmaven.artifact.threads=16"

# Create/ensure user (reuses existing GID if noble already has 1000)
RUN set -eux; \
    if ! getent group "${BUILD_GID}" >/dev/null; then groupadd -g "${BUILD_GID}" maven; fi; \
    if ! getent passwd "${BUILD_UID}" >/dev/null; then useradd -l -u "${BUILD_UID}" -g "${BUILD_GID}" -m -d /home/maven -s /bin/sh maven; fi; \
    mkdir -p /workspace "${MAVEN_REPO}"; \
    chown -R "${BUILD_UID}:${BUILD_GID}" /home/maven /workspace

USER ${BUILD_UID}:${BUILD_GID}
WORKDIR /workspace

# Keep cache-friendly layering
COPY --link --chown=${BUILD_UID}:${BUILD_GID} pom.xml pom.xml
COPY --link --chown=${BUILD_UID}:${BUILD_GID} quality ./quality

RUN --mount=type=cache,id=maven-repo,target=/home/maven/.m2/repository,uid=${BUILD_UID},gid=${BUILD_GID},mode=0775,sharing=locked \
  mvn -B -ntp dependency:go-offline

COPY --link --chown=${BUILD_UID}:${BUILD_GID} src ./src
RUN --mount=type=cache,id=maven-repo,target=/home/maven/.m2/repository,uid=${BUILD_UID},gid=${BUILD_GID},mode=0775,sharing=locked \
  mvn -B -ntp -T 1C \
    -Dquarkus.package.jar.type=fast-jar \
    package \
    -DskipTests

# ── jlink: create a stripped-down custom JRE ──
# Quarkus fast-jar spreads classes across lib/, app/, and quarkus/ directories.
# We collect all JARs into the classpath so jdeps can resolve cross-jar references.
# java.net.http  – OTel OTLP exporter resolves HTTP sender via SPI (invisible to jdeps)
# java.management – Micrometer JVM metrics + MBeans
# jdk.zipfs      – Quarkus/SmallRye Config reads application.yml from classpath jar: URLs;
#                   the ZIP filesystem provider is service-loaded and not detected by jdeps
# APP_JARS is a newline-separated list of space-free jar paths; split it into jdeps arguments.
# hadolint ignore=SC2086
RUN set -eux; \
    CLASSPATH=$(find /workspace/target/quarkus-app/lib -name '*.jar' -printf '%p:' 2>/dev/null) && \
    APP_JARS="$(find /workspace/target/quarkus-app/app /workspace/target/quarkus-app/quarkus -maxdepth 1 -type f -name '*.jar' 2>/dev/null)" && \
    DEPS=$(jdeps \
      --ignore-missing-deps \
      --print-module-deps \
      --multi-release ${JAVA_RELEASE} \
      --class-path "$CLASSPATH" \
      /workspace/target/quarkus-app/quarkus-run.jar \
      $APP_JARS 2>/dev/null || echo "java.base") && \
    DEPS="${DEPS},java.net.http,java.management,jdk.zipfs" && \
    echo "jlink modules: $DEPS" && \
    jlink \
      --add-modules "$DEPS" \
      --strip-debug \
      --compress zip-6 \
      --no-header-files \
      --no-man-pages \
      --output /workspace/out/jre

# ------------ DOCKER CLI STAGE (prep perms here, not in distroless) -----------------------
FROM ${IMAGE_DOCKER_CLI} AS docker_cli
# Copy only what we need (docker + compose/buildx plugins) and ensure executable bits
RUN set -eux; \
    mkdir -p /out/cli-plugins; \
    cp -v /usr/local/bin/docker /out/docker; \
    chmod 0555 /out/docker; \
    for name in docker-compose docker-buildx; do \
      found=""; \
      for d in \
        /usr/local/lib/docker/cli-plugins \
        /usr/libexec/docker/cli-plugins \
        /usr/local/libexec/docker/cli-plugins \
        /usr/lib/docker/cli-plugins \
      ; do \
        if [ -f "$d/$name" ]; then \
          cp -v "$d/$name" "/out/cli-plugins/$name"; \
          chmod 0555 "/out/cli-plugins/$name"; \
          found="yes"; break; \
        fi; \
      done; \
      if [ -z "$found" ]; then echo "WARN: plugin $name not found in expected locations"; fi; \
    done

#-----------------------  RUNTIME STAGE -----------------------
FROM ${IMAGE_RUNTIME} AS runner
# The distroless nonroot account, by number so a runtime can verify it is not root.
ARG RUNTIME_USER=65532
ARG RUNTIME_GROUP=65532
#ARG RUNTIME_USER=1001
#ARG RUNTIME_GROUP=1001
ENV RUNTIME_USER=${RUNTIME_USER}
ENV RUNTIME_GROUP=${RUNTIME_GROUP}
ENV JAVA_TOOL_OPTIONS="\
    -Djava.security.egd=file:/dev/./urandom \
    -XX:MaxRAMPercentage=75 \
    -XX:+ExitOnOutOfMemoryError \
    -XX:+UseContainerSupport \
    -Xlog:gc+init=info \
    -Xlog:gc+exit=info \
    --enable-native-access=ALL-UNNAMED \
    --sun-misc-unsafe-memory-access=allow"

COPY --from=builder --chown=${RUNTIME_USER}:${RUNTIME_GROUP} --chmod=0555 /workspace/out/jre/ /opt/jre/
COPY --from=builder --chown=${RUNTIME_USER}:${RUNTIME_GROUP} /workspace/target/quarkus-app/ /app/quarkus-app/
COPY --from=docker_cli --chmod=0555 /out/docker /usr/local/bin/docker
COPY --from=docker_cli --chmod=0555 /out/cli-plugins/ /usr/local/lib/docker/cli-plugins/

LABEL org.opencontainers.image.title="orchestrator" \
      org.opencontainers.image.description="Quarkus control-plane for Docker Compose benchmarking" \
      org.opencontainers.image.source="https://github.com/George-C-Odes/Observability-Benchmarking"

EXPOSE 3002
WORKDIR /app
USER ${RUNTIME_USER}:${RUNTIME_GROUP}
ENTRYPOINT ["/opt/jre/bin/java","-jar","/app/quarkus-app/quarkus-run.jar"]
