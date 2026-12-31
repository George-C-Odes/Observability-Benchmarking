package io.github.georgecodes.benchmarking.quarkus.rest;

import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.Tracer;
import io.quarkus.test.junit.QuarkusTest;
import io.quarkus.test.junit.QuarkusTestProfile;
import io.quarkus.test.junit.TestProfile;
import jakarta.inject.Inject;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * Checks the sampler that the running OpenTelemetry SDK applies, not only its configuration.
 *
 * <p>Quarkus 4 samples 10% of root spans by default, which would make this service do less tracing
 * work than the other benchmark targets.
 */
@QuarkusTest
@TestProfile(TraceSamplingTest.SdkEnabled.class)
@DisplayName("Trace sampling")
public class TraceSamplingTest {

    private static final int ROOT_SPANS = 100;

    @Inject
    Tracer tracer;

    @Test
    @DisplayName("Every root span is sampled")
    public void testEveryRootSpanIsSampled() {
        long sampled = IntStream.range(0, ROOT_SPANS).filter(i -> isRootSpanSampled()).count();

        assertEquals(ROOT_SPANS, sampled, "sampled root spans");
    }

    private boolean isRootSpanSampled() {
        Span span = tracer.spanBuilder("root").setNoParent().startSpan();
        try {
            return span.getSpanContext().isSampled();
        } finally {
            span.end();
        }
    }

    /**
     * Enables the SDK, which is disabled by default, without exporting anything.
     *
     * <p>Quarkus raises the default sampling ratio to 100% in test mode, which would hide a
     * ratio-based sampler. Set the production default instead; {@code parentbased_always_on} ignores it.
     */
    public static class SdkEnabled implements QuarkusTestProfile {

        @Override
        public Map<String, String> getConfigOverrides() {
            return Map.of(
                "quarkus.otel.sdk.disabled", "false",
                "quarkus.otel.traces.sampler.arg", "0.1",
                "quarkus.otel.traces.exporter", "none",
                "quarkus.otel.metrics.exporter", "none",
                "quarkus.otel.logs.exporter", "none");
        }
    }
}
