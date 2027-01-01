package io.github.georgecodes.benchmarking.pekko.infra;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.jvm.ClassLoaderMetrics;
import io.micrometer.core.instrument.binder.jvm.JvmGcMetrics;
import io.micrometer.core.instrument.binder.jvm.JvmMemoryMetrics;
import io.micrometer.core.instrument.binder.jvm.JvmThreadMetrics;

/**
 * Micrometer binders for {@code jvm.*} metrics.
 *
 * <p>Off by default, like in the other benchmark services, because the extra work would make the
 * results incomparable. {@code METRIC_MM_JVM=true} turns them on.
 */
public final class JvmMetrics {

    private JvmMetrics() {
    }

    /**
     * Registers the binders. They stay registered until the application ends.
     *
     * @param registry registry that receives the metrics
     */
    @SuppressWarnings("resource") // JvmGcMetrics lives for the entire application lifetime
    public static void bindTo(MeterRegistry registry) {
        new ClassLoaderMetrics().bindTo(registry);
        new JvmMemoryMetrics().bindTo(registry);
        new JvmGcMetrics().bindTo(registry);
        new JvmThreadMetrics().bindTo(registry);
    }
}
