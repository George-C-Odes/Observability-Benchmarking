package io.github.georgecodes.benchmarking.helidon.se.infra;

import io.helidon.config.Config;
import io.helidon.health.HealthCheckResponse;
import io.helidon.service.registry.Services;
import io.helidon.tracing.Tracer;
import io.helidon.tracing.providers.opentelemetry.HelidonOpenTelemetry;
import io.helidon.webserver.observe.ObserveFeature;
import io.helidon.webserver.observe.health.HealthObserver;
import io.helidon.webserver.observe.tracing.TracingObserver;
import io.helidon.webserver.observe.tracing.spi.TracingSemanticConventionsProvider;
import io.opentelemetry.api.OpenTelemetry;

import java.util.Map;

/**
 * Factory for the Helidon {@link ObserveFeature} that bundles health checks.
 * <p>
 * Extracted from the application entry point to keep the composition root
 * focused on wiring (SRP).
 */
public final class ObservabilityFeatureFactory {

    static {
        // Helidon accepts this only once, and only before its first use.
        Services.set(TracingSemanticConventionsProvider.class, HttpSpanConventions::new);
    }

    private ObservabilityFeatureFactory() {
    }

    /**
     * Creates an {@link ObserveFeature} with a liveness health check.
     *
     * @param serviceName human-readable service name included in the health detail
     * @return configured observe feature
     */
    public static ObserveFeature create(String serviceName) {
        return ObserveFeature.just(HealthObserver.builder()
                .addCheck(() -> HealthCheckResponse.builder()
                        .status(true)
                        .detail("service", serviceName)
                        .build())
                .build());
    }

    /**
     * Creates an {@link ObserveFeature} with a liveness health check and a tracing observer.
     * <p>
     * The observer uses the given OpenTelemetry SDK. The tracer that Helidon builds from
     * {@code tracing.*} settings would add a second SDK, which samples every request without
     * honouring the sampling decision of the caller.
     *
     * @param serviceName human-readable service name included in the health detail
     * @param config application configuration root
     * @param openTelemetry the application's OpenTelemetry SDK
     * @return configured observe feature
     */
    public static ObserveFeature create(String serviceName, Config config, OpenTelemetry openTelemetry) {
        Tracer tracer = HelidonOpenTelemetry.create(
                openTelemetry, openTelemetry.getTracer("io.helidon.webserver"), Map.of());
        return ObserveFeature.builder()
                .addObserver(TracingObserver.create(tracer, config.get("tracing")))
                .addObserver(HealthObserver.builder()
                        .addCheck(() -> HealthCheckResponse.builder()
                                .status(true)
                                .detail("service", serviceName)
                                .build())
                        .build())
                .build();
    }
}
