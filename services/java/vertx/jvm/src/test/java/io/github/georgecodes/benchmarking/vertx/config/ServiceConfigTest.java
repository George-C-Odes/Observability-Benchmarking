package io.github.georgecodes.benchmarking.vertx.config;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * Unit tests for {@link ServiceConfig}.
 */
class ServiceConfigTest {

    @Test
    void recordFieldsAreAccessible() {
        ServiceConfig config = new ServiceConfig(9090, 200, 8, false, false);

        assertEquals(9090, config.port());
        assertEquals(200, config.cacheSize());
        assertEquals(8, config.eventLoopSize());
    }

    @Test
    void resolvedEventLoopSizeReturnsExplicitValue() {
        ServiceConfig config = new ServiceConfig(8080, 50000, 6, false, false);
        assertEquals(6, config.resolvedEventLoopSize());
    }

    @Test
    void resolvedEventLoopSizeComputesDefault() {
        ServiceConfig config = new ServiceConfig(8080, 50000, 0, false, false);
        int expected = Math.max(2, Runtime.getRuntime().availableProcessors() * 2);
        assertEquals(expected, config.resolvedEventLoopSize());
    }

    @Test
    void resolvedEventLoopSizeFallsBackForNegativeValue() {
        ServiceConfig config = new ServiceConfig(8080, 50000, -1, false, false);
        int expected = Math.max(2, Runtime.getRuntime().availableProcessors() * 2);
        assertEquals(expected, config.resolvedEventLoopSize());
    }

    @Test
    void fromEnvironmentUsesDefaultsForMissingAndBlankValues() {
        ServiceConfig config = ServiceConfig.fromEnvironment(key -> switch (key) {
            case "SERVICE_PORT" -> "   ";
            case "CACHE_SIZE" -> null;
            case "VERTX_EVENT_LOOP_SIZE", "METRIC_MM_JVM", "METRIC_MM_HTTP" -> "";
            default -> throw new IllegalArgumentException("Unexpected key: " + key);
        });

        assertEquals(8080, config.port());
        assertEquals(50000L, config.cacheSize());
        assertEquals(0, config.eventLoopSize());
    }

    @Test
    void fromEnvironmentTrimsAndParsesNumericValues() {
        Map<String, String> environment = Map.of(
            "SERVICE_PORT", " 9091 ",
            "CACHE_SIZE", " 123456 ",
            "VERTX_EVENT_LOOP_SIZE", " 12 "
        );

        ServiceConfig config = ServiceConfig.fromEnvironment(environment::get);

        assertEquals(9091, config.port());
        assertEquals(123456L, config.cacheSize());
        assertEquals(12, config.eventLoopSize());
    }

    @Test
    void fromEnvironmentRejectsInvalidNumericValues() {
        Function<String, String> environmentProvider = key -> switch (key) {
            case "SERVICE_PORT" -> "not-a-number";
            case "CACHE_SIZE" -> "50000";
            case "VERTX_EVENT_LOOP_SIZE" -> "2";
            default -> throw new IllegalArgumentException("Unexpected key: " + key);
        };

        assertThrows(NumberFormatException.class, () -> ServiceConfig.fromEnvironment(environmentProvider));
    }

    @Test
    void fromEnvironmentRejectsNullEnvironmentProvider() {
        assertThrows(NullPointerException.class, () -> ServiceConfig.fromEnvironment(null));
    }

    @Test
    void fromEnvironmentUsesDefaultsForAllMissingValues() {
        assertEquals(new ServiceConfig(8080, 50000L, 0, false, false), ServiceConfig.fromEnvironment(_ -> null));
    }

    @Test
    void fromEnvironmentUsesDefaultsForAllBlankValues() {
        assertEquals(new ServiceConfig(8080, 50000L, 0, false, false), ServiceConfig.fromEnvironment(_ -> " "));
    }

    @Test
    void publicEnvironmentEntryPointReadsCurrentProcessEnvironment() {
        assertEquals(ServiceConfig.fromEnvironment(System::getenv), ServiceConfig.fromEnvironment());
    }

    @Test
    void fromEnvironmentRejectsOverflowAndInvalidCacheOrEventLoopValues() {
        for (Map<String, String> environment : List.of(
                Map.of("SERVICE_PORT", "2147483648"),
                Map.of("CACHE_SIZE", "not-a-number"),
                Map.of("CACHE_SIZE", "9223372036854775808"),
                Map.of("VERTX_EVENT_LOOP_SIZE", "not-a-number"))) {
            assertThrows(NumberFormatException.class, () -> ServiceConfig.fromEnvironment(environment::get));
        }
    }

    @Test
    void metricSwitchesAreReadSeparately() {
        assertEquals(new ServiceConfig(8080, 50000L, 0, true, false),
            ServiceConfig.fromEnvironment(Map.of("METRIC_MM_JVM", "true")::get));
        assertEquals(new ServiceConfig(8080, 50000L, 0, false, true),
            ServiceConfig.fromEnvironment(Map.of("METRIC_MM_HTTP", "true", "METRIC_MM_JVM", "false")::get));
    }
}
