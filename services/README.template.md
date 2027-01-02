<!-- Generated from `services/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/README.md` directly. -->

# Services

The benchmarked services, one directory per language and framework. Each one serves an endpoint for every threading model that it supports, and all endpoints do the same work per request; the [benchmark contract](../docs/benchmarking.md) defines what must be equal, and the [integration tests](../integration-tests/README.md) compare responses, telemetry, and settings. They cannot show that a handler really reads its cache; a review of the code has to confirm that.

| Framework | Guide | Thread models |
|-----------|-------|---------------|
| Spring Boot, Tomcat | [JVM](java/spring/jvm/tomcat/README.md), [native](java/spring/native/tomcat/README.md) | Platform, virtual |
| Spring Boot, Netty | [JVM](java/spring/jvm/netty/README.md), [native](java/spring/native/netty/README.md) | Reactive |
| Quarkus | [JVM](java/quarkus/jvm/README.md), [native](java/quarkus/native/README.md) | Platform, virtual, reactive |
| Micronaut | [JVM and native](java/micronaut/README.md) | Platform, virtual, reactive |
| Helidon SE and MP | [JVM and native](java/helidon/README.md) | Virtual |
| Spark | [JVM](java/spark/jvm/README.md) | Platform, virtual |
| Javalin | [JVM](java/javalin/jvm/README.md) | Platform, virtual |
| Dropwizard | [JVM](java/dropwizard/jvm/README.md) | Platform, virtual |
| Vert.x | [JVM](java/vertx/jvm/README.md) | Reactive |
| Pekko | [JVM](java/pekko/jvm/README.md) | Reactive |
| Go Fiber | [Go](go/fiber/README.md) | Goroutines |
| Django | [WSGI and ASGI](python/django/README.md) | Platform, reactive |

[Adding a service](../docs/adding-a-service.md) lists the steps for a new one.

## Docker commands

Docker Compose builds all images. The commands in this section build a single image without it.

### Builder images for native services

Oracle GraalVM, which the Dockerfiles use:
  ```bash
docker pull container-registry-frankfurt.oracle.com/graalvm/native-image:{{JAVA_MAJOR_VERSION}}.{{JAVA_MINOR_PATCH_VERSION}}-ol9
  ```
GraalVM Community Edition, which does not support G1 in native images and would need changes to the build options:
  ```bash
docker pull ghcr.io/graalvm/native-image-community:{{JAVA_MAJOR_VERSION}}.{{JAVA_MINOR_PATCH_VERSION}}-ol9
  ```

### Service Image Builders
Run these from the repository root. The IntelliJ configurations with the prefix `[build-img]` in `.run/` contain the same commands.

**spring-jvm-tomcat-platform**
```powershell
docker buildx build `
  -f services/java/spring/jvm/Dockerfile `
  -t {{SPRING_JVM_TOMCAT_PLATFORM_IMAGE}} `
  --build-arg PROFILE=tomcat `
  --build-arg SPRING_BOOT_VERSION={{SPRING_BOOT_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPRING_JVM_TOMCAT_PLATFORM_IMAGE}} `
  --load `
  services/java
```
**spring-jvm-tomcat-virtual**
```powershell
docker buildx build `
    -f services/java/spring/jvm/Dockerfile `
    -t {{SPRING_JVM_TOMCAT_VIRTUAL_IMAGE}} `
    --build-arg PROFILE=tomcat `
    --build-arg SPRING_BOOT_VERSION={{SPRING_BOOT_VERSION}} `
    --build-arg BUILDKIT_BUILD_NAME={{SPRING_JVM_TOMCAT_VIRTUAL_IMAGE}} `
    --load `
    services/java
```
**spring-jvm-netty**
```powershell
docker buildx build `
  -f services/java/spring/jvm/Dockerfile `
  -t {{SPRING_JVM_NETTY_IMAGE}} `
  --build-arg PROFILE=netty `
  --build-arg SPRING_BOOT_VERSION={{SPRING_BOOT_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPRING_JVM_NETTY_IMAGE}} `
  --load `
  services/java
```
**spring-native-tomcat-platform**
```powershell
docker buildx build `
  -f services/java/spring/native/Dockerfile `
  -t {{SPRING_NATIVE_TOMCAT_PLATFORM_IMAGE}} `
  --build-arg PROFILE=tomcat `
  --build-arg VIRTUAL_ENABLED=false `
  --build-arg SPRING_BOOT_VERSION={{SPRING_BOOT_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPRING_NATIVE_TOMCAT_PLATFORM_IMAGE}} `
  --load `
  services/java
```
**spring-native-tomcat-virtual**
```powershell
docker buildx build `
  -f services/java/spring/native/Dockerfile `
  -t {{SPRING_NATIVE_TOMCAT_VIRTUAL_IMAGE}} `
  --build-arg PROFILE=tomcat `
  --build-arg VIRTUAL_ENABLED=true `
  --build-arg SPRING_BOOT_VERSION={{SPRING_BOOT_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPRING_NATIVE_TOMCAT_VIRTUAL_IMAGE}} `
  --load `
  services/java
```
**spring-native-netty**
```powershell
docker buildx build `
  -f services/java/spring/native/Dockerfile `
  -t {{SPRING_NATIVE_NETTY_IMAGE}} `
  --build-arg PROFILE=netty `
  --build-arg VIRTUAL_ENABLED=false `
  --build-arg SPRING_BOOT_VERSION={{SPRING_BOOT_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPRING_NATIVE_NETTY_IMAGE}} `
  --load `
  services/java
```
**quarkus-jvm**
```powershell
docker buildx build `
  -f services/java/quarkus/jvm/Dockerfile `
  -t {{QUARKUS_JVM_IMAGE}} `
  --build-arg QUARKUS_VERSION={{QUARKUS_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{QUARKUS_JVM_IMAGE}} `
  --load `
  services/java
```
**quarkus-native**
```powershell
docker buildx build `
    -f services/java/quarkus/native/Dockerfile `
    -t {{QUARKUS_NATIVE_IMAGE}} `
    --build-arg QUARKUS_VERSION={{QUARKUS_VERSION}} `
    --build-arg BUILDKIT_BUILD_NAME={{QUARKUS_NATIVE_IMAGE}} `
    --load `
    services/java
```
**micronaut-jvm**
```powershell
docker buildx build `
  -f services/java/micronaut/jvm/Dockerfile `
  -t {{MICRONAUT_JVM_IMAGE}} `
  --build-arg MICRONAUT_VERSION={{MICRONAUT_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{MICRONAUT_JVM_IMAGE}} `
  --load `
  services/java
```
**micronaut-native**
```powershell
docker buildx build `
  -f services/java/micronaut/native/Dockerfile `
  -t {{MICRONAUT_NATIVE_IMAGE}} `
  --build-arg MICRONAUT_VERSION={{MICRONAUT_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{MICRONAUT_NATIVE_IMAGE}} `
  --load `
  services/java
```
**helidon-se-jvm**
```powershell
docker buildx build `
  -f services/java/helidon/se/jvm/Dockerfile `
  -t {{HELIDON_SE_JVM_IMAGE}} `
  --build-arg HELIDON_VERSION={{HELIDON_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{HELIDON_SE_JVM_IMAGE}} `
  --load `
  services/java
```
**helidon-se-native**
```powershell
docker buildx build `
  -f services/java/helidon/se/native/Dockerfile `
  -t {{HELIDON_SE_NATIVE_IMAGE}} `
  --build-arg HELIDON_VERSION={{HELIDON_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{HELIDON_SE_NATIVE_IMAGE}} `
  --load `
  services/java
```
**helidon-mp-jvm**
```powershell
docker buildx build `
  -f services/java/helidon/mp/jvm/Dockerfile `
  -t {{HELIDON_MP_JVM_IMAGE}} `
  --build-arg HELIDON_VERSION={{HELIDON_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{HELIDON_MP_JVM_IMAGE}} `
  --load `
  services/java
```
**helidon-mp-native**
```powershell
docker buildx build `
  -f services/java/helidon/mp/native/Dockerfile `
  -t {{HELIDON_MP_NATIVE_IMAGE}} `
  --build-arg HELIDON_VERSION={{HELIDON_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{HELIDON_MP_NATIVE_IMAGE}} `
  --load `
  services/java
```
**spark-jvm-platform**
```powershell
docker buildx build `
  -f services/java/spark/jvm/Dockerfile `
  -t {{SPARK_JVM_PLATFORM_IMAGE}} `
  --build-arg SPARK_VERSION={{SPARK_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPARK_JVM_IMAGE}} `
  --load `
  services/java
```
**spark-jvm-virtual**
```powershell
docker buildx build `
  -f services/java/spark/jvm/Dockerfile `
  -t {{SPARK_JVM_VIRTUAL_IMAGE}} `
  --build-arg SPARK_VERSION={{SPARK_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPARK_JVM_IMAGE}} `
  --load `
  services/java
```
**javalin-jvm-platform**
```powershell
docker buildx build `
  -f services/java/javalin/jvm/Dockerfile `
  -t {{JAVALIN_JVM_PLATFORM_IMAGE}} `
  --build-arg JAVALIN_VERSION={{JAVALIN_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{JAVALIN_JVM_IMAGE}} `
  --load `
  services/java
```
**javalin-jvm-virtual**
```powershell
docker buildx build `
  -f services/java/javalin/jvm/Dockerfile `
  -t {{JAVALIN_JVM_VIRTUAL_IMAGE}} `
  --build-arg JAVALIN_VERSION={{JAVALIN_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{JAVALIN_JVM_IMAGE}} `
  --load `
  services/java
```
**dropwizard-jvm-platform**
```powershell
docker buildx build `
  -f services/java/dropwizard/jvm/Dockerfile `
  -t {{DROPWIZARD_JVM_PLATFORM_IMAGE}} `
  --build-arg DROPWIZARD_VERSION={{DROPWIZARD_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{DROPWIZARD_JVM_IMAGE}} `
  --load `
  services/java
```
**dropwizard-jvm-virtual**
```powershell
docker buildx build `
  -f services/java/dropwizard/jvm/Dockerfile `
  -t {{DROPWIZARD_JVM_VIRTUAL_IMAGE}} `
  --build-arg DROPWIZARD_VERSION={{DROPWIZARD_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{DROPWIZARD_JVM_IMAGE}} `
  --load `
  services/java
```
**vertx-jvm**
```powershell
docker buildx build `
  -f services/java/vertx/jvm/Dockerfile `
  -t {{VERTX_JVM_IMAGE}} `
  --build-arg VERTX_VERSION={{VERTX_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{VERTX_JVM_IMAGE}} `
  --load `
  services/java
```
**pekko-jvm**
```powershell
docker buildx build `
  -f services/java/pekko/jvm/Dockerfile `
  -t {{PEKKO_JVM_IMAGE}} `
  --build-arg PEKKO_VERSION={{PEKKO_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{PEKKO_JVM_IMAGE}} `
  --load `
  services/java
```
**go**
```powershell
docker buildx build `
    -f services/go/fiber/Dockerfile `
    -t {{GO_IMAGE}} `
    --build-arg GO_VERSION={{GO_VERSION}} `
    --build-arg BUILDKIT_BUILD_NAME={{GO_IMAGE}} `
    --load `
    services/go/fiber
```
**django-platform**
```powershell
docker buildx build `
    -f services/python/django/gunicorn/WSGI/Dockerfile `
    -t {{DJANGO_PLATFORM_IMAGE}} `
    --build-arg PYTHON_VERSION={{PYTHON_VERSION}} `
    --build-arg BUILDKIT_BUILD_NAME={{DJANGO_PLATFORM_IMAGE}} `
    --load `
    services/python/django
```
**django-reactive**
```powershell
docker buildx build `
    -f services/python/django/gunicorn/ASGI/Dockerfile `
    -t {{DJANGO_REACTIVE_IMAGE}} `
    --build-arg PYTHON_VERSION={{PYTHON_VERSION}} `
    --build-arg BUILDKIT_BUILD_NAME={{DJANGO_REACTIVE_IMAGE}} `
    --load `
    services/python/django
```
