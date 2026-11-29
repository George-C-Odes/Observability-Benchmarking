package io.github.georgecodes.benchmarking.orchestrator.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.github.georgecodes.benchmarking.orchestrator.application.health.HealthAggregate;
import io.github.georgecodes.benchmarking.orchestrator.application.health.ServiceHealth;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class HealthAggregateResponseTest {

  @Test
  void mapsEveryServiceHealthFieldToItsApiCounterpartInOrder() {
    ServiceHealth up =
        new ServiceHealth("quarkus-jvm", "up", 200, 12L, null, "http://quarkus-jvm:8080", "OK");
    ServiceHealth down =
        new ServiceHealth(
            "go", "down", null, 2000L, "timeout after 2000ms", "http://go:8080", null);

    HealthAggregateResponse response =
        HealthAggregateResponse.from(new HealthAggregate(List.of(up, down)));

    assertEquals(
        List.of(
            new ServiceHealthResponse(
                "quarkus-jvm", "up", 200, 12L, null, "http://quarkus-jvm:8080", "OK"),
            new ServiceHealthResponse(
                "go", "down", null, 2000L, "timeout after 2000ms", "http://go:8080", null)),
        response.services());
  }

  @Test
  void responseSnapshotIsImmutable() {
    List<ServiceHealthResponse> services = new ArrayList<>();
    services.add(new ServiceHealthResponse("a", "pending", null, null, null, null, null));

    HealthAggregateResponse response = new HealthAggregateResponse(services);
    services.clear();

    assertEquals(1, response.services().size());
    assertThrows(UnsupportedOperationException.class, () -> response.services().clear());
  }
}
