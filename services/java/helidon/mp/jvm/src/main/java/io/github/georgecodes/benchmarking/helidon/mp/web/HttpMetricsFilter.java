package io.github.georgecodes.benchmarking.helidon.mp.web;

import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.metrics.DoubleHistogram;
import jakarta.inject.Inject;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerRequestFilter;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.container.ContainerResponseFilter;
import jakarta.ws.rs.ext.Provider;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Records {@code http.server.request.duration}, the metric that the other benchmark services get
 * from their OpenTelemetry instrumentation.
 * <p>
 * Micrometer is not used here, because its timers always add a second metric for the maximum.
 * The attributes are built once for each method and status.
 */
@Provider
public class HttpMetricsFilter implements ContainerRequestFilter, ContainerResponseFilter {

    /** Request property that holds the start time in nanoseconds. */
    private static final String START_PROPERTY = "http.metrics.start";

    /** Route of this benchmark's single endpoint. */
    private static final String ROUTE = "/hello/virtual";

    /** Bucket boundaries in seconds that the OpenTelemetry HTTP conventions recommend. */
    private static final List<Double> BUCKETS =
            List.of(0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0);

    /**
     * Identifies one set of attributes.
     *
     * @param method HTTP method
     * @param status HTTP response status code
     */
    private record Key(String method, int status) { }

    /** Attributes of the requests seen so far. */
    private final ConcurrentMap<Key, Attributes> attributes = new ConcurrentHashMap<>(16);
    /** Whether HTTP metrics are recorded. */
    private final boolean enabled;
    /** Request durations in seconds. */
    private final DoubleHistogram duration;

    @Inject
    public HttpMetricsFilter(
            OpenTelemetry openTelemetry,
            @SuppressWarnings("DuplicateStringLiteralInspection")
            @ConfigProperty(name = "HELIDON_MICROMETER_ENABLED", defaultValue = "true") boolean enabled) {
        this.enabled = enabled;
        this.duration = createHistogram(openTelemetry);
    }

    @Override
    public void filter(ContainerRequestContext request) {
        if (enabled) {
            request.setProperty(START_PROPERTY, System.nanoTime());
        }
    }

    @Override
    public void filter(ContainerRequestContext request, ContainerResponseContext response) {
        if (enabled && request.getProperty(START_PROPERTY) instanceof Long start) {
            var key = new Key(request.getMethod(), response.getStatus());
            duration.record((System.nanoTime() - start) / 1e9,
                    attributes.computeIfAbsent(key, HttpMetricsFilter::createAttributes));
        }
    }

    private static Attributes createAttributes(Key key) {
        return Attributes.builder()
                .put("http.request.method", key.method())
                .put("http.route", ROUTE)
                .put("http.response.status_code", key.status())
                .put("url.scheme", "http")
                .build();
    }

    private static DoubleHistogram createHistogram(OpenTelemetry openTelemetry) {
        return openTelemetry.getMeter("io.github.georgecodes.benchmarking.helidon")
                .histogramBuilder("http.server.request.duration")
                .setUnit("s")
                .setDescription("Duration of HTTP server requests.")
                .setExplicitBucketBoundariesAdvice(BUCKETS)
                .build();
    }
}
