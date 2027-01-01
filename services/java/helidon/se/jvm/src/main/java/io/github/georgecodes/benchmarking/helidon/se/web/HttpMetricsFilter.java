package io.github.georgecodes.benchmarking.helidon.se.web;

import io.helidon.webserver.http.Filter;
import io.helidon.webserver.http.FilterChain;
import io.helidon.webserver.http.RoutingRequest;
import io.helidon.webserver.http.RoutingResponse;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.metrics.DoubleHistogram;

import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Records {@code http.server.request.duration}, the metric that the other benchmark services get
 * from their OpenTelemetry instrumentation.
 * <p>
 * Micrometer is not used here, because its timers always add a second metric for the maximum.
 * The attributes are built once for each method, route, and status.
 */
public final class HttpMetricsFilter implements Filter {

    /** Bucket boundaries in seconds that the OpenTelemetry HTTP conventions recommend. */
    private static final List<Double> BUCKETS =
            List.of(0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0);

    /**
     * Identifies one set of attributes.
     *
     * @param method HTTP method
     * @param route matched route, or {@code null} if none matched; never the path, which has no limit
     * @param status HTTP response status code
     */
    private record Key(String method, String route, int status) { }

    /** Attributes of the requests seen so far. */
    private final ConcurrentMap<Key, Attributes> attributes = new ConcurrentHashMap<>(16);
    /** Request durations in seconds. */
    private final DoubleHistogram duration;

    public HttpMetricsFilter(OpenTelemetry openTelemetry) {
        this.duration = createHistogram(openTelemetry);
    }

    @Override
    public void filter(FilterChain chain, RoutingRequest req, RoutingResponse res) {
        long start = System.nanoTime();
        try {
            chain.proceed();
        } finally {
            var key = new Key(req.prologue().method().text(), req.matchingPattern().orElse(null), res.status().code());
            duration.record((System.nanoTime() - start) / 1e9,
                    attributes.computeIfAbsent(key, HttpMetricsFilter::createAttributes));
        }
    }

    private static Attributes createAttributes(Key key) {
        var builder = Attributes.builder()
                .put("http.request.method", key.method())
                .put("http.response.status_code", key.status())
                .put("url.scheme", "http");
        if (key.route() != null) {
            builder.put("http.route", key.route());
        }
        return builder.build();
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
