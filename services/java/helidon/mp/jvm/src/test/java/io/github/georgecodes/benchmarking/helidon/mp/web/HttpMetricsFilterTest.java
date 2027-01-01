package io.github.georgecodes.benchmarking.helidon.mp.web;

import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.metrics.SdkMeterProvider;
import io.opentelemetry.sdk.metrics.data.HistogramPointData;
import io.opentelemetry.sdk.metrics.data.MetricData;
import io.opentelemetry.sdk.testing.exporter.InMemoryMetricReader;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerResponseContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HttpMetricsFilterTest {

    private final InMemoryMetricReader reader = InMemoryMetricReader.create();
    private final OpenTelemetrySdk sdk = OpenTelemetrySdk.builder()
            .setMeterProvider(SdkMeterProvider.builder().registerMetricReader(reader).build())
            .build();

    @AfterEach
    void tearDown() {
        sdk.close();
    }

    @Test
    void recordsNothingWhenDisabled() {
        ContainerRequestContext request = new RequestContextHandler("GET").proxy();
        new HttpMetricsFilter(sdk, false).filter(request);
        new HttpMetricsFilter(sdk, false).filter(request, responseContext(200));
        // A start time from an enabled filter makes no difference.
        new HttpMetricsFilter(sdk, true).filter(request);
        new HttpMetricsFilter(sdk, false).filter(request, responseContext(200));

        assertTrue(reader.collectAllMetrics().isEmpty());
    }

    @Test
    void ignoresAResponseWithoutAStartTime() {
        new HttpMetricsFilter(sdk, true).filter(new RequestContextHandler("GET").proxy(), responseContext(200));

        assertTrue(reader.collectAllMetrics().isEmpty());
    }

    @Test
    void recordsEachStatusWithTheStandardBuckets() {
        HttpMetricsFilter filter = new HttpMetricsFilter(sdk, true);
        for (int status : new int[]{200, 200, 404}) {
            ContainerRequestContext request = new RequestContextHandler("GET").proxy();
            filter.filter(request);
            filter.filter(request, responseContext(status));
        }

        var metrics = reader.collectAllMetrics();
        assertEquals(1, metrics.size());
        MetricData metric = metrics.iterator().next();
        assertEquals("http.server.request.duration", metric.getName());
        assertEquals("s", metric.getUnit());
        assertEquals(Map.of(200L, 2L, 404L, 1L),
                metric.getHistogramData().getPoints().stream().collect(Collectors.toMap(
                        point -> point.getAttributes().get(AttributeKey.longKey("http.response.status_code")),
                        HistogramPointData::getCount)));
        var point = metric.getHistogramData().getPoints().iterator().next();
        assertEquals(List.of(0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0),
                point.getBoundaries());
        assertEquals("GET", point.getAttributes().get(AttributeKey.stringKey("http.request.method")));
        assertEquals("/hello/virtual", point.getAttributes().get(AttributeKey.stringKey("http.route")));
        assertEquals("http", point.getAttributes().get(AttributeKey.stringKey("url.scheme")));
    }

    private static ContainerResponseContext responseContext(int status) {
        return (ContainerResponseContext) Proxy.newProxyInstance(
                ContainerResponseContext.class.getClassLoader(),
                new Class<?>[]{ContainerResponseContext.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "getStatus" -> status;
                    case "hashCode" -> System.identityHashCode(proxy);
                    case "equals" -> proxy == args[0];
                    case "toString" -> "ContainerResponseContext[status=" + status + ']';
                    default -> null;
                });
    }

    private static final class RequestContextHandler implements InvocationHandler {
        private final Map<String, Object> properties = new HashMap<>();
        private final String method;

        private RequestContextHandler(String method) {
            this.method = method;
        }

        private ContainerRequestContext proxy() {
            return (ContainerRequestContext) Proxy.newProxyInstance(
                    ContainerRequestContext.class.getClassLoader(),
                    new Class<?>[]{ContainerRequestContext.class},
                    this);
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) {
            return switch (method.getName()) {
                case "setProperty" -> {
                    properties.put((String) args[0], args[1]);
                    yield null;
                }
                case "getProperty" -> properties.get((String) args[0]);
                case "getMethod" -> this.method;
                case "hashCode" -> System.identityHashCode(proxy);
                case "equals" -> proxy == args[0];
                case "toString" -> "ContainerRequestContext[method=" + this.method + ']';
                default -> null;
            };
        }
    }
}
