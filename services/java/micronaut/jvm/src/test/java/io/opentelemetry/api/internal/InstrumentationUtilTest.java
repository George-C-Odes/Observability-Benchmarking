package io.opentelemetry.api.internal;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.opentelemetry.context.Context;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;

/**
 * Libraries compiled against the pre-1.63.0 package resolve this bridge at runtime, so it must keep
 * the suppression semantics of the relocated implementation.
 */
class InstrumentationUtilTest {

    @Test
    void suppressesInstrumentationOnlyWhileTheRunnableExecutes() {
        AtomicBoolean suppressedInside = new AtomicBoolean();

        InstrumentationUtil.suppressInstrumentation(
                () -> suppressedInside.set(InstrumentationUtil.shouldSuppressInstrumentation(Context.current())));

        assertTrue(suppressedInside.get());
        assertFalse(InstrumentationUtil.shouldSuppressInstrumentation(Context.current()));
        assertFalse(InstrumentationUtil.shouldSuppressInstrumentation(Context.root()));
    }

    @Test
    void agreesWithTheRelocatedImplementation() {
        io.opentelemetry.api.impl.InstrumentationUtil.suppressInstrumentation(
                () -> assertTrue(InstrumentationUtil.shouldSuppressInstrumentation(Context.current())));
    }
}
