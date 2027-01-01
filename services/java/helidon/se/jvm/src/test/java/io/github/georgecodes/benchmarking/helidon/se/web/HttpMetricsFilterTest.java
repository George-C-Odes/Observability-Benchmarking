package io.github.georgecodes.benchmarking.helidon.se.web;

import io.helidon.http.HttpPrologue;
import io.helidon.http.Method;
import io.helidon.http.Status;
import io.helidon.webserver.http.RoutingRequest;
import io.helidon.webserver.http.RoutingResponse;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.metrics.SdkMeterProvider;
import io.opentelemetry.sdk.metrics.data.HistogramPointData;
import io.opentelemetry.sdk.metrics.data.MetricData;
import io.opentelemetry.sdk.testing.exporter.InMemoryMetricReader;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

class HttpMetricsFilterTest {
    private final InMemoryMetricReader reader = InMemoryMetricReader.create();
    private final OpenTelemetrySdk sdk = OpenTelemetrySdk.builder()
            .setMeterProvider(SdkMeterProvider.builder().registerMetricReader(reader).build())
            .build();
    private final HttpMetricsFilter filter = new HttpMetricsFilter(sdk);

    @AfterEach
    void tearDown() {
        sdk.close();
    }

    @Test
    void recordsEachStatusWithTheStandardBuckets() {
        int[] proceeded = {0};
        for (int status : new int[]{200, 200, 404}) {
            filter.filter(() -> proceeded[0]++, request(), response(status));
        }

        assertEquals(3, proceeded[0]);
        MetricData metric = onlyMetric();
        assertEquals("http.server.request.duration", metric.getName());
        assertEquals("s", metric.getUnit());
        assertEquals(Map.of(200L, 2L, 404L, 1L), counts(metric));
        var point = metric.getHistogramData().getPoints().iterator().next();
        assertEquals(List.of(0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0),
                point.getBoundaries());
        assertEquals("GET", point.getAttributes().get(AttributeKey.stringKey("http.request.method")));
        assertEquals("/hello/virtual", point.getAttributes().get(AttributeKey.stringKey("http.route")));
        assertEquals("http", point.getAttributes().get(AttributeKey.stringKey("url.scheme")));
    }

    @Test
    void recordsAndPropagatesDownstreamFailure() {
        IllegalStateException failure = new IllegalStateException("handler failed");

        assertSame(failure, assertThrows(IllegalStateException.class,
                () -> filter.filter(() -> { throw failure; }, request(), response(500))));

        assertEquals(Map.of(500L, 1L), counts(onlyMetric()));
    }

    @Test
    void unmatchedPathsShareOneSeriesWithoutRoute() {
        for (String path : List.of("/unknown/1", "/unknown/2")) {
            filter.filter(() -> { }, request(path, Optional.empty()), response(404));
        }

        var points = onlyMetric().getHistogramData().getPoints();
        assertEquals(1, points.size());
        var point = points.iterator().next();
        assertEquals(2, point.getCount());
        assertNull(point.getAttributes().get(AttributeKey.stringKey("http.route")));
    }

    private MetricData onlyMetric() {
        var metrics = reader.collectAllMetrics();
        assertEquals(1, metrics.size());
        return metrics.iterator().next();
    }

    private static Map<Long, Long> counts(MetricData metric) {
        return metric.getHistogramData().getPoints().stream().collect(Collectors.toMap(
                point -> point.getAttributes().get(AttributeKey.longKey("http.response.status_code")),
                HistogramPointData::getCount));
    }

    private static RoutingRequest request() {
        return request("/hello/virtual", Optional.of("/hello/virtual"));
    }

    private static RoutingRequest request(String path, Optional<String> route) {
        HttpPrologue prologue = HttpPrologue.create(
                "HTTP/1.1", "HTTP", "1.1", Method.GET, path, false);
        return (RoutingRequest) Proxy.newProxyInstance(
                RoutingRequest.class.getClassLoader(), new Class<?>[]{RoutingRequest.class},
                (_, method, _) -> switch (method.getName()) {
                    case "prologue" -> prologue;
                    case "matchingPattern" -> route;
                    default -> throw new AssertionError("Unexpected request method: " + method);
                });
    }

    private static RoutingResponse response(int status) {
        return (RoutingResponse) Proxy.newProxyInstance(
                RoutingResponse.class.getClassLoader(), new Class<?>[]{RoutingResponse.class},
                (_, method, _) -> {
                    if ("status".equals(method.getName())) {
                        return Status.create(status);
                    }
                    throw new AssertionError("Unexpected response method: " + method);
                });
    }
}
