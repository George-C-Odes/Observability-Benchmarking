package io.github.georgecodes.benchmarking.orchestrator.security;

import static io.restassured.RestAssured.given;

import io.quarkus.test.junit.QuarkusTest;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** Verifies that only known host names are served, which blocks DNS rebinding. */
@QuarkusTest
class HostValidationTest {

  @ParameterizedTest
  @ValueSource(
      strings = {
        "localhost:3002",
        "LOCALHOST:3002",
        "127.0.0.1:3002",
        "[::1]:3002",
        "orchestrator:3002"
      })
  void servesKnownHosts(String host) {
    given().header("Host", host).when().get("/q/health/live").then().statusCode(200);
  }

  @ParameterizedTest
  @CsvSource({
    "evil.example:3002, /v1/env",
    "evil.example:3002, /q/health/live",
    "orchestrator.evil.example, /v1/env",
    "192.168.1.10:3002, /v1/env"
  })
  void refusesOtherHosts(String host, String path) {
    given().header("Host", host).when().get(path).then().statusCode(400);
  }
}
