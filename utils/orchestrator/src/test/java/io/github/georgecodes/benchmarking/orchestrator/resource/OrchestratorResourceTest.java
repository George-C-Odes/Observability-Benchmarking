package io.github.georgecodes.benchmarking.orchestrator.resource;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.anyOf;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.notNullValue;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.quarkus.test.junit.QuarkusTest;
import io.restassured.http.ContentType;
import io.restassured.specification.RequestSpecification;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.junit.jupiter.api.Test;

/** Unit tests for OrchestratorResource. Tests command validation, execution, and job management. */
@QuarkusTest
public class OrchestratorResourceTest {

  @ConfigProperty(name = "orchestrator.api-key")
  String apiKey;

  /** Test that /v1/run requires authentication. */
  @Test
  public void testRunRequiresAuth() {
    given()
        .contentType(ContentType.JSON)
        .body("{\"command\":\"docker ps\"}")
        .when()
        .post("/v1/run")
        .then()
        .statusCode(401);
  }

  /** Test that /v1/run validates command format. */
  @Test
  public void testRunValidatesCommand() {
    given()
        .header("Authorization", "Bearer " + apiKey)
        .contentType(ContentType.JSON)
        .body("{}")
        .when()
        .post("/v1/run")
        .then()
        .statusCode(anyOf(is(400), is(500)));
  }

  /** Test that /v1/run accepts valid docker compose command. */
  @Test
  public void testRunAcceptsValidCommand() {
    given()
        .header("Authorization", "Bearer " + apiKey)
        .contentType(ContentType.JSON)
        .body("{\"command\":\"docker compose version\"}")
        .when()
        .post("/v1/run")
        .then()
        .statusCode(anyOf(is(200), is(201), is(202)))
        .body("jobId", notNullValue());
  }

  /** Test that /v1/run rejects invalid commands with dangerous patterns. */
  @Test
  public void testRunRejectsDangerousCommand() {
    given()
        .header("Authorization", "Bearer " + apiKey)
        .contentType(ContentType.JSON)
        .body("{\"command\":\"docker ps; rm -rf /\"}")
        .when()
        .post("/v1/run")
        .then()
        .statusCode(400);
  }

  /** Test that /v1/run rejects commands with invalid prefix. */
  @Test
  public void testRunRejectsInvalidPrefix() {
    given()
        .header("Authorization", "Bearer " + apiKey)
        .contentType(ContentType.JSON)
        .body("{\"command\":\"rm -rf /tmp\"}")
        .when()
        .post("/v1/run")
        .then()
        .statusCode(400);
  }

  /** Test that /v1/jobs/{jobId} returns job status. */
  @Test
  public void testGetJobStatus() {
    // First, create a job
    String jobId =
        given()
            .header("Authorization", "Bearer " + apiKey)
            .contentType(ContentType.JSON)
            .body("{\"command\":\"docker compose version\"}")
            .when()
            .post("/v1/run")
            .then()
            .statusCode(anyOf(is(200), is(201), is(202)))
            .extract()
            .path("jobId");

    // Then, get its status
    given()
        .when()
        .get("/v1/jobs/" + jobId)
        .then()
        .statusCode(200)
        .body("jobId", equalTo(jobId))
        .body("status", notNullValue());
  }

  /** Test that unknown jobs are reported as missing, with or without a run ID. */
  @Test
  public void testUnknownJobIsNotFound() {
    String job = "/v1/jobs/" + UUID.randomUUID();
    given().when().get(job).then().statusCode(404);
    given().queryParam("runId", "run-1").when().get(job).then().statusCode(404);
    given().queryParam("runId", "run-1").when().get(job + "/events").then().statusCode(404);
  }

  /** Test that events are numbered and that a client can resume after the last one it received. */
  @Test
  public void testEventStreamResumesAfterLastEventId() {
    String jobId =
        given()
            .header("Authorization", "Bearer " + apiKey)
            .contentType(ContentType.JSON)
            .body("{\"command\":\"docker compose version\"}")
            .when()
            .post("/v1/run")
            .then()
            .statusCode(200)
            .extract()
            .path("jobId");

    // The stream ends when the job does, so this holds every event.
    List<String> all = readEvents(jobId, null);
    int last = all.size();
    assertTrue(last > 3, "a job should publish several events");
    for (int i = 0; i < last; i++) {
      assertTrue(all.get(i).contains("id:" + (i + 1) + "\n"), "events should be numbered from 1");
      assertTrue(all.get(i).contains("data:{"), "events should still carry JSON");
    }
    assertTrue(all.getLast().contains("terminalSummary"), "the last event should be terminal");

    assertEquals(all.subList(2, last), readEvents(jobId, "2"), "only newer events should be sent");
    assertEquals(List.of(), readEvents(jobId, String.valueOf(last)), "nothing should be repeated");
    assertEquals(all, readEvents(jobId, "not-a-number"), "an unusable ID should replay everything");
  }

  private static List<String> readEvents(String jobId, String lastEventId) {
    RequestSpecification request = given().accept("text/event-stream");
    if (lastEventId != null) {
      request.header("Last-Event-ID", lastEventId);
    }
    String body =
        request
            .when()
            .get("/v1/jobs/" + jobId + "/events")
            .then()
            .statusCode(200)
            .extract()
            .asString();
    return Arrays.stream(body.split("\n\n"))
        .filter(event -> !event.isBlank())
        .map(event -> event.strip() + "\n")
        .toList();
  }
}
