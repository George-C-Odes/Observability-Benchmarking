<!-- Generated from `services/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/README.md` directly. -->

# Services

The benchmarked services, one directory per language and framework. Each one serves an endpoint for every threading model that it supports, and all endpoints do the same work per request; the [benchmark contract](../docs/benchmarking.md) defines what must be equal, and the [integration tests](../integration-tests/README.md) compare responses, telemetry, and settings. They cannot show that a handler really reads its cache; a review of the code has to confirm that.

| Framework           | Guide                                                                                  | Thread models               |
|---------------------|----------------------------------------------------------------------------------------|-----------------------------|
| Spring Boot, Tomcat | [JVM](java/spring/jvm/tomcat/README.md), [native](java/spring/native/tomcat/README.md) | Platform, virtual           |
| Spring Boot, Netty  | [JVM](java/spring/jvm/netty/README.md), [native](java/spring/native/netty/README.md)   | Reactive                    |
| Quarkus             | [JVM](java/quarkus/jvm/README.md), [native](java/quarkus/native/README.md)             | Platform, virtual, reactive |
| Micronaut           | [JVM and native](java/micronaut/README.md)                                             | Platform, virtual, reactive |
| Helidon SE and MP   | [JVM and native](java/helidon/README.md)                                               | Virtual                     |
| Spark               | [JVM](java/spark/jvm/README.md)                                                        | Platform, virtual           |
| Javalin             | [JVM](java/javalin/jvm/README.md)                                                      | Platform, virtual           |
| Dropwizard          | [JVM](java/dropwizard/jvm/README.md)                                                   | Platform, virtual           |
| Vert.x              | [JVM](java/vertx/jvm/README.md)                                                        | Reactive                    |
| Pekko               | [JVM](java/pekko/jvm/README.md)                                                        | Reactive                    |
| Go Fiber            | [Go](go/fiber/README.md)                                                               | Goroutines                  |
| Django              | [WSGI and ASGI](python/django/README.md)                                               | Platform, reactive          |

[Adding a service](../docs/adding-a-service.md) lists the steps for a new one.

## Docker commands

Docker Compose builds all images. The commands in this section build a single image without it.

### Builder images for native services

Oracle GraalVM, which the Dockerfiles use:
  ```bash
docker pull container-registry-frankfurt.oracle.com/graalvm/native-image:25.0.5.0.3-ol9
  ```
GraalVM Community Edition, which does not support G1 in native images and would need changes to the build options:
  ```bash
docker pull ghcr.io/graalvm/native-image-community:25.0.5.0.3-ol9
  ```

### Service Image Builders
Run these from the repository root. The IntelliJ configurations with the prefix `[build-img]` in `.run/` contain the same commands.

**spring-jvm-tomcat-platform**
```powershell
docker buildx build `
  -f services/java/spring/jvm/Dockerfile `
  -t spring-jvm-tomcat-platform:4.2.1-java25 `
  --build-arg PROFILE=tomcat `
  --build-arg SPRING_BOOT_VERSION=4.2.1 `
  --build-arg BUILDKIT_BUILD_NAME=spring-jvm-tomcat-platform:4.2.1-java25 `
  --load `
  services/java
```
**spring-jvm-tomcat-virtual**
```powershell
docker buildx build `
    -f services/java/spring/jvm/Dockerfile `
    -t spring-jvm-tomcat-virtual:4.2.1-java25 `
    --build-arg PROFILE=tomcat `
    --build-arg SPRING_BOOT_VERSION=4.2.1 `
    --build-arg BUILDKIT_BUILD_NAME=spring-jvm-tomcat-virtual:4.2.1-java25 `
    --load `
    services/java
```
**spring-jvm-netty**
```powershell
docker buildx build `
  -f services/java/spring/jvm/Dockerfile `
  -t spring-jvm-netty:4.2.1-java25 `
  --build-arg PROFILE=netty `
  --build-arg SPRING_BOOT_VERSION=4.2.1 `
  --build-arg BUILDKIT_BUILD_NAME=spring-jvm-netty:4.2.1-java25 `
  --load `
  services/java
```
**spring-native-tomcat-platform**
```powershell
docker buildx build `
  -f services/java/spring/native/Dockerfile `
  -t spring-native-tomcat-platform:4.2.1-java25 `
  --build-arg PROFILE=tomcat `
  --build-arg VIRTUAL_ENABLED=false `
  --build-arg SPRING_BOOT_VERSION=4.2.1 `
  --build-arg BUILDKIT_BUILD_NAME=spring-native-tomcat-platform:4.2.1-java25 `
  --load `
  services/java
```
**spring-native-tomcat-virtual**
```powershell
docker buildx build `
  -f services/java/spring/native/Dockerfile `
  -t spring-native-tomcat-virtual:4.2.1-java25 `
  --build-arg PROFILE=tomcat `
  --build-arg VIRTUAL_ENABLED=true `
  --build-arg SPRING_BOOT_VERSION=4.2.1 `
  --build-arg BUILDKIT_BUILD_NAME=spring-native-tomcat-virtual:4.2.1-java25 `
  --load `
  services/java
```
**spring-native-netty**
```powershell
docker buildx build `
  -f services/java/spring/native/Dockerfile `
  -t spring-native-netty:4.2.1-java25 `
  --build-arg PROFILE=netty `
  --build-arg VIRTUAL_ENABLED=false `
  --build-arg SPRING_BOOT_VERSION=4.2.1 `
  --build-arg BUILDKIT_BUILD_NAME=spring-native-netty:4.2.1-java25 `
  --load `
  services/java
```
**quarkus-jvm**
```powershell
docker buildx build `
  -f services/java/quarkus/jvm/Dockerfile `
  -t quarkus-jvm:4.0.2.1-java25 `
  --build-arg QUARKUS_VERSION=4.0.2.1 `
  --build-arg BUILDKIT_BUILD_NAME=quarkus-jvm:4.0.2.1-java25 `
  --load `
  services/java
```
**quarkus-native**
```powershell
docker buildx build `
    -f services/java/quarkus/native/Dockerfile `
    -t quarkus-native:4.0.2.1-java25 `
    --build-arg QUARKUS_VERSION=4.0.2.1 `
    --build-arg BUILDKIT_BUILD_NAME=quarkus-native:4.0.2.1-java25 `
    --load `
    services/java
```
**micronaut-jvm**
```powershell
docker buildx build `
  -f services/java/micronaut/jvm/Dockerfile `
  -t micronaut-jvm:5.3.3-java25 `
  --build-arg MICRONAUT_VERSION=5.3.3 `
  --build-arg BUILDKIT_BUILD_NAME=micronaut-jvm:5.3.3-java25 `
  --load `
  services/java
```
**micronaut-native**
```powershell
docker buildx build `
  -f services/java/micronaut/native/Dockerfile `
  -t micronaut-native:5.3.3-java25 `
  --build-arg MICRONAUT_VERSION=5.3.3 `
  --build-arg BUILDKIT_BUILD_NAME=micronaut-native:5.3.3-java25 `
  --load `
  services/java
```
**helidon-se-jvm**
```powershell
docker buildx build `
  -f services/java/helidon/se/jvm/Dockerfile `
  -t helidon-se-jvm:4.5.8-java25 `
  --build-arg HELIDON_VERSION=4.5.8 `
  --build-arg BUILDKIT_BUILD_NAME=helidon-se-jvm:4.5.8-java25 `
  --load `
  services/java
```
**helidon-se-native**
```powershell
docker buildx build `
  -f services/java/helidon/se/native/Dockerfile `
  -t helidon-se-native:4.5.8-java25 `
  --build-arg HELIDON_VERSION=4.5.8 `
  --build-arg BUILDKIT_BUILD_NAME=helidon-se-native:4.5.8-java25 `
  --load `
  services/java
```
**helidon-mp-jvm**
```powershell
docker buildx build `
  -f services/java/helidon/mp/jvm/Dockerfile `
  -t helidon-mp-jvm:4.5.8-java25 `
  --build-arg HELIDON_VERSION=4.5.8 `
  --build-arg BUILDKIT_BUILD_NAME=helidon-mp-jvm:4.5.8-java25 `
  --load `
  services/java
```
**helidon-mp-native**
```powershell
docker buildx build `
  -f services/java/helidon/mp/native/Dockerfile `
  -t helidon-mp-native:4.5.8-java25 `
  --build-arg HELIDON_VERSION=4.5.8 `
  --build-arg BUILDKIT_BUILD_NAME=helidon-mp-native:4.5.8-java25 `
  --load `
  services/java
```
**spark-jvm-platform**
```powershell
docker buildx build `
  -f services/java/spark/jvm/Dockerfile `
  -t spark-jvm-platform:3.0.5-java25 `
  --build-arg SPARK_VERSION=3.0.5 `
  --build-arg BUILDKIT_BUILD_NAME=spark-jvm:3.0.5-java25 `
  --load `
  services/java
```
**spark-jvm-virtual**
```powershell
docker buildx build `
  -f services/java/spark/jvm/Dockerfile `
  -t spark-jvm-virtual:3.0.5-java25 `
  --build-arg SPARK_VERSION=3.0.5 `
  --build-arg BUILDKIT_BUILD_NAME=spark-jvm:3.0.5-java25 `
  --load `
  services/java
```
**javalin-jvm-platform**
```powershell
docker buildx build `
  -f services/java/javalin/jvm/Dockerfile `
  -t javalin-jvm-platform:7.3.0-java25 `
  --build-arg JAVALIN_VERSION=7.3.0 `
  --build-arg BUILDKIT_BUILD_NAME=javalin-jvm:7.3.0-java25 `
  --load `
  services/java
```
**javalin-jvm-virtual**
```powershell
docker buildx build `
  -f services/java/javalin/jvm/Dockerfile `
  -t javalin-jvm-virtual:7.3.0-java25 `
  --build-arg JAVALIN_VERSION=7.3.0 `
  --build-arg BUILDKIT_BUILD_NAME=javalin-jvm:7.3.0-java25 `
  --load `
  services/java
```
**dropwizard-jvm-platform**
```powershell
docker buildx build `
  -f services/java/dropwizard/jvm/Dockerfile `
  -t dropwizard-jvm-platform:5.0.3-java25 `
  --build-arg DROPWIZARD_VERSION=5.0.3 `
  --build-arg BUILDKIT_BUILD_NAME=dropwizard-jvm:5.0.3-java25 `
  --load `
  services/java
```
**dropwizard-jvm-virtual**
```powershell
docker buildx build `
  -f services/java/dropwizard/jvm/Dockerfile `
  -t dropwizard-jvm-virtual:5.0.3-java25 `
  --build-arg DROPWIZARD_VERSION=5.0.3 `
  --build-arg BUILDKIT_BUILD_NAME=dropwizard-jvm:5.0.3-java25 `
  --load `
  services/java
```
**vertx-jvm**
```powershell
docker buildx build `
  -f services/java/vertx/jvm/Dockerfile `
  -t vertx-jvm:5.2.5-java25 `
  --build-arg VERTX_VERSION=5.2.5 `
  --build-arg BUILDKIT_BUILD_NAME=vertx-jvm:5.2.5-java25 `
  --load `
  services/java
```
**pekko-jvm**
```powershell
docker buildx build `
  -f services/java/pekko/jvm/Dockerfile `
  -t pekko-jvm:1.5.0-java25 `
  --build-arg PEKKO_VERSION=1.5.0 `
  --build-arg BUILDKIT_BUILD_NAME=pekko-jvm:1.5.0-java25 `
  --load `
  services/java
```
**go**
```powershell
docker buildx build `
    -f services/go/fiber/Dockerfile `
    -t go:1.27.5 `
    --build-arg GO_VERSION=1.27.5 `
    --build-arg BUILDKIT_BUILD_NAME=go:1.27.5 `
    --load `
    services/go/fiber
```
**django-platform**
```powershell
docker buildx build `
    -f services/python/django/gunicorn/WSGI/Dockerfile `
    -t django-platform:6.1.4-python3.13 `
    --build-arg PYTHON_VERSION=3.13.18 `
    --build-arg BUILDKIT_BUILD_NAME=django-platform:6.1.4-python3.13 `
    --load `
    services/python/django
```
**django-reactive**
```powershell
docker buildx build `
    -f services/python/django/gunicorn/ASGI/Dockerfile `
    -t django-reactive:6.1.4-python3.13 `
    --build-arg PYTHON_VERSION=3.13.18 `
    --build-arg BUILDKIT_BUILD_NAME=django-reactive:6.1.4-python3.13 `
    --load `
    services/python/django
```
