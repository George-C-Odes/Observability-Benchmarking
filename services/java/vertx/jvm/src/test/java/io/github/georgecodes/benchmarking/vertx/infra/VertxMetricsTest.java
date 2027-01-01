package io.github.georgecodes.benchmarking.vertx.infra;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.vertx.core.Future;
import io.vertx.core.Vertx;
import io.vertx.core.http.HttpMethod;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;

class VertxMetricsTest {

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void recordsServerMetricsOnlyWhenEnabled(boolean enabled) throws Exception {
        var registry = new SimpleMeterRegistry();
        Vertx vertx = VertxMetrics.addTo(Vertx.builder(), enabled, registry).build();
        try {
            var server = await(vertx.createHttpServer()
                    .requestHandler(request -> request.response().end())
                    .listen(0, "127.0.0.1"));
            // Vert.x closes a client that is garbage collected, so keep a reference until the response is here.
            var client = vertx.createHttpClient();
            var request = await(client.request(HttpMethod.GET, server.actualPort(), "127.0.0.1", "/"));
            assertEquals(200, await(request.send()).statusCode());
            await(client.close());

            assertEquals(enabled, registry.getMeters().stream()
                    .anyMatch(meter -> meter.getId().getName().startsWith("vertx.http.server")));
        } finally {
            await(vertx.close());
        }
    }

    private static <T> T await(Future<T> future) throws Exception {
        return future.toCompletionStage().toCompletableFuture().get(10, TimeUnit.SECONDS);
    }
}
