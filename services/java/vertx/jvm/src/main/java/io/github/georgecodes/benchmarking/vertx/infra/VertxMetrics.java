package io.github.georgecodes.benchmarking.vertx.infra;

import io.micrometer.core.instrument.MeterRegistry;
import io.vertx.core.VertxBuilder;
import io.vertx.micrometer.MicrometerMetricsFactory;

/** Adds the Micrometer {@code vertx.*} metrics to a Vert.x instance. */
public final class VertxMetrics {

    private VertxMetrics() {
    }

    /**
     * Adds the metrics when they are enabled. Vert.x ignores {@code MetricsOptions.setEnabled(false)}
     * once it has a metrics factory, so the factory itself is left out.
     *
     * @param builder  Vert.x builder
     * @param enabled  whether to record the metrics
     * @param registry registry that receives the metrics
     * @return the same builder
     */
    public static VertxBuilder addTo(VertxBuilder builder, boolean enabled, MeterRegistry registry) {
        return enabled ? builder.withMetrics(new MicrometerMetricsFactory(registry)) : builder;
    }
}
