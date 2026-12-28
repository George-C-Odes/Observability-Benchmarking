package io.github.georgecodes.benchmarking.javalin.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import java.lang.reflect.Method;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * Unit tests for {@link ServiceConfig} and its nested enums.
 */
class ServiceConfigTest {

    // ── ThreadMode ──────────────────────────────────────────────────────

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"  ", "\t"})
    void threadModeDefaultsToPlatform(String input) {
        assertEquals(ServiceConfig.ThreadMode.PLATFORM, ServiceConfig.ThreadMode.fromEnv(input));
    }

    @ParameterizedTest
    @ValueSource(strings = {"virtual", "vthread", "vthreads", "vt", "VIRTUAL", " vt "})
    void threadModeVirtualVariants(String input) {
        assertEquals(ServiceConfig.ThreadMode.VIRTUAL, ServiceConfig.ThreadMode.fromEnv(input));
    }

    @ParameterizedTest
    @ValueSource(strings = {"platform", "thread", "threads", "pt", "PLATFORM", " pt "})
    void threadModePlatformVariants(String input) {
        assertEquals(ServiceConfig.ThreadMode.PLATFORM, ServiceConfig.ThreadMode.fromEnv(input));
    }

    @Test
    void threadModeRejectsInvalid() {
        assertThrows(IllegalArgumentException.class, () -> ServiceConfig.ThreadMode.fromEnv("bogus"));
    }

    // ── HandlerExecutionMode ────────────────────────────────────────────

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"  "})
    void handlerModeDefaultsToDirect(String input) {
        assertEquals(ServiceConfig.HandlerExecutionMode.DIRECT, ServiceConfig.HandlerExecutionMode.fromEnv(input));
    }

    @ParameterizedTest
    @ValueSource(strings = {"direct", "DIRECT", " direct "})
    void handlerModeDirect(String input) {
        assertEquals(ServiceConfig.HandlerExecutionMode.DIRECT, ServiceConfig.HandlerExecutionMode.fromEnv(input));
    }

    @ParameterizedTest
    @ValueSource(strings = {"offload", "executor", "OFFLOAD", " executor "})
    void handlerModeOffload(String input) {
        assertEquals(ServiceConfig.HandlerExecutionMode.OFFLOAD, ServiceConfig.HandlerExecutionMode.fromEnv(input));
    }

    @Test
    void handlerModeRejectsInvalid() {
        assertThrows(IllegalArgumentException.class, () -> ServiceConfig.HandlerExecutionMode.fromEnv("bogus"));
    }

    // ── Record construction ─────────────────────────────────────────────

    @Test
    void recordFieldsAreAccessible() {
        ServiceConfig config = new ServiceConfig(
            9090,
            ServiceConfig.ThreadMode.VIRTUAL,
            200,
            32, 4, 5000, 30000L,
            ServiceConfig.HandlerExecutionMode.OFFLOAD,
            16
        );

        assertEquals(9090, config.port());
        assertEquals(ServiceConfig.ThreadMode.VIRTUAL, config.threadMode());
        assertEquals(200, config.cacheSize());
        assertEquals(32, config.jettyMaxThreads());
        assertEquals(4, config.jettyMinThreads());
        assertEquals(5000, config.jettyAcceptQueueSize());
        assertEquals(30000L, config.jettyIdleTimeoutMs());
        assertEquals(ServiceConfig.HandlerExecutionMode.OFFLOAD, config.handlerExecutionMode());
        assertEquals(16, config.platformExecutorThreads());
    }

    @Test
    void fromEnvironmentReturnsDefaults() {
        // Only assert concrete defaults when the env vars are absent;
        // skip gracefully in CI / developer shells that set them.
        assumeTrue(System.getenv("SERVICE_PORT") == null,
            "SERVICE_PORT is set — skipping defaults assertion");
        assumeTrue(System.getenv("CACHE_SIZE") == null,
            "CACHE_SIZE is set — skipping defaults assertion");
        assumeTrue(System.getenv("THREAD_MODE") == null,
            "THREAD_MODE is set — skipping defaults assertion");

        ServiceConfig config = ServiceConfig.fromEnvironment();
        assertEquals(8080, config.port());
        assertEquals(ServiceConfig.ThreadMode.PLATFORM, config.threadMode());
        assertEquals(50000L, config.cacheSize());
    }

    @Test
    void defaultValues() {
        ServiceConfig config = new ServiceConfig(
            8080,
            ServiceConfig.ThreadMode.PLATFORM,
            50000,
            0, 0, 10000, 60000L,
            ServiceConfig.HandlerExecutionMode.DIRECT,
            0
        );
        assertEquals(8080, config.port());
        assertEquals(ServiceConfig.ThreadMode.PLATFORM, config.threadMode());
        assertEquals(50000, config.cacheSize());
        assertEquals(0, config.jettyMaxThreads());
        assertEquals(0, config.jettyMinThreads());
        assertEquals(10000, config.jettyAcceptQueueSize());
        assertEquals(60000L, config.jettyIdleTimeoutMs());
        assertEquals(ServiceConfig.HandlerExecutionMode.DIRECT, config.handlerExecutionMode());
        assertEquals(0, config.platformExecutorThreads());
    }

    @Test
    void parseIntHelperUsesDefaultForBlankAndTrimsNumericInput() throws Exception {
        assertEquals(42, invokeParseInt(null));
        assertEquals(42, invokeParseInt("   "));
        assertEquals(7, invokeParseInt(" 7 "));
    }

    @Test
    void parseLongHelperUsesDefaultForBlankAndTrimsNumericInput() throws Exception {
        assertEquals(99L, invokeParseLong(null));
        assertEquals(99L, invokeParseLong("\t"));
        assertEquals(15L, invokeParseLong(" 15 "));
    }

    private int invokeParseInt(String value) throws Exception {
        Method method = ServiceConfig.class.getDeclaredMethod("parseInt", String.class, int.class);
        method.setAccessible(true);
        return (int) method.invoke(null, value, 42);
    }

    private long invokeParseLong(String value) throws Exception {
        Method method = ServiceConfig.class.getDeclaredMethod("parseLong", String.class, long.class);
        method.setAccessible(true);
        return (long) method.invoke(null, value, 99L);
    }
}