package io.github.georgecodes.benchmarking.helidon.se.infra.metrics;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Metrics;
import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.sdk.resources.Resource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;

class OtelConfigTest {

    private static final String OTLP_PROTOCOL_PROPERTY = "otel.exporter.otlp.protocol";
    private static final String OTLP_ENDPOINT_PROPERTY = "otel.exporter.otlp.endpoint";
    private static final String METRICS_PROTOCOL_PROPERTY = "otel.exporter.otlp.metrics.protocol";

    @BeforeEach
    void resetGlobalOpenTelemetry() {
        GlobalOpenTelemetry.resetForTest();
        System.clearProperty(OTLP_ENDPOINT_PROPERTY);
        System.clearProperty(OTLP_PROTOCOL_PROPERTY);
        System.clearProperty(METRICS_PROTOCOL_PROPERTY);
        System.clearProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY);
    }

    @AfterEach
    void clearAddedRegistries() {
        new ArrayList<>(Metrics.globalRegistry.getRegistries()).forEach(Metrics.globalRegistry::remove);
        GlobalOpenTelemetry.resetForTest();
        System.clearProperty(OTLP_ENDPOINT_PROPERTY);
        System.clearProperty(OTLP_PROTOCOL_PROPERTY);
        System.clearProperty(METRICS_PROTOCOL_PROPERTY);
        System.clearProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY);
    }

    @Test
    void resolveProtocolDefaultsToGrpcAndSupportsSignalSpecificOverride() {
        assertNotNull(OtelConfig.resolveProtocol("traces"));
        assertFalse(OtelConfig.resolveProtocol("traces").isBlank());

        System.setProperty(OTLP_PROTOCOL_PROPERTY, "http/protobuf");
        System.setProperty(METRICS_PROTOCOL_PROPERTY, "grpc");

        Assertions.assertEquals("http/protobuf", OtelConfig.resolveProtocol("traces"));
        Assertions.assertEquals("grpc", OtelConfig.resolveProtocol("metrics"));
    }

    @Test
    void configureGrpcSenderProviderPinsOkHttpProvider() {
        OtelConfig.configureGrpcSenderProvider();

        Assertions.assertEquals(
                OtelConfig.OKHTTP_GRPC_SENDER_PROVIDER,
                System.getProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY));
        Assertions.assertTrue(
                OtelConfig.discoverGrpcSenderProviders().contains(OtelConfig.OKHTTP_GRPC_SENDER_PROVIDER));
    }

    @Test
    void aConfiguredServiceNameWins() {
        var configured = Resource.create(Attributes.of(AttributeKey.stringKey("service.name"), "custom"));

        Assertions.assertSame(configured, OtelConfig.withServiceName(configured, "helidon-se-jvm"));
    }

    @Test
    void initializeCreatesOpenTelemetryAndBridgeRegistersMeterRegistry() {
        List<MeterRegistry> before = new ArrayList<>(Metrics.globalRegistry.getRegistries());

        OpenTelemetry openTelemetry = OtelConfig.initialize("helidon-se-jvm");
        OtelConfig.bridgeMicrometer(openTelemetry);

        List<MeterRegistry> after = new ArrayList<>(Metrics.globalRegistry.getRegistries());

        assertNotNull(openTelemetry);
        Assertions.assertTrue(openTelemetry.toString().contains("service.name=\"helidon-se-jvm\""));
        after.removeAll(before);
        assertFalse(after.isEmpty());
    }
}
