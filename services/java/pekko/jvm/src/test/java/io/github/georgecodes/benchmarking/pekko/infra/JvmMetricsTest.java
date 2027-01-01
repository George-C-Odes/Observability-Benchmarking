package io.github.georgecodes.benchmarking.pekko.infra;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class JvmMetricsTest {

    @Test
    void bindsOnlyJvmMeters() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();

        JvmMetrics.bindTo(registry);

        assertFalse(registry.getMeters().isEmpty());
        assertTrue(registry.getMeters().stream()
            .allMatch(meter -> meter.getId().getName().startsWith("jvm.")), registry::getMetersAsString);
        registry.close();
    }
}
