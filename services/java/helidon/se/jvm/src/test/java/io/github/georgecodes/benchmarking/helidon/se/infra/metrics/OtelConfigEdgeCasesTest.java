package io.github.georgecodes.benchmarking.helidon.se.infra.metrics;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Properties;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class OtelConfigEdgeCasesTest {
    private Properties originalProperties;

    @BeforeEach
    void saveProperties() {
        originalProperties = (Properties) System.getProperties().clone();
        System.getProperties().keySet().removeIf(key -> key.toString().startsWith("otel.")
                || key.equals(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY));
    }

    @AfterEach
    void restoreProperties() {
        System.setProperties(originalProperties);
    }

    @Test
    void httpOnlySignalsDoNotSelectGrpcSender() {
        // Signal environment settings take precedence over the global system property.
        for (String signal : List.of("TRACES", "METRICS", "LOGS")) {
            String variable = "OTEL_EXPORTER_OTLP_" + signal + "_PROTOCOL";
            String protocol = System.getenv(variable);
            Assumptions.assumeTrue(protocol == null || protocol.isBlank(), variable + " must be unset or blank");
        }
        System.setProperty(OtelConfig.OTLP_PROTOCOL_PROPERTY, " HTTP/PROTOBUF ");
        OtelConfig.configureGrpcSenderProvider();
        assertNull(System.getProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY));
        assertEquals("http/protobuf", OtelConfig.resolveProtocol("traces"));
    }

    @Test
    void explicitSenderIsPreservedEvenWhenUnavailable() {
        System.setProperty(OtelConfig.OTLP_PROTOCOL_PROPERTY, "grpc");
        System.setProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY, "custom.Provider");
        OtelConfig.configureGrpcSenderProvider();
        assertEquals("custom.Provider", System.getProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY));
    }

    @Test
    void blankSenderFallsBackToOkHttpAndBlankSignalProtocolFallsBackToGlobal() {
        String signalProtocol = System.getenv("OTEL_EXPORTER_OTLP_TRACES_PROTOCOL");
        Assumptions.assumeTrue(signalProtocol == null || signalProtocol.isBlank(),
                "OTEL_EXPORTER_OTLP_TRACES_PROTOCOL must be unset or blank");
        System.setProperty(OtelConfig.OTLP_PROTOCOL_PROPERTY, " GRPC ");
        System.setProperty("otel.exporter.otlp.traces.protocol", " ");
        System.setProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY, " ");

        OtelConfig.configureGrpcSenderProvider();

        assertEquals("grpc", OtelConfig.resolveProtocol("traces"));
        assertEquals(OtelConfig.OKHTTP_GRPC_SENDER_PROVIDER,
                System.getProperty(OtelConfig.GRPC_SENDER_PROVIDER_PROPERTY));
    }

    @Test
    void blankGlobalProtocolFallsBackToDefault() {
        String environmentProtocol = System.getenv(OtelConfig.OTLP_PROTOCOL_ENV);
        String signalProtocol = System.getenv("OTEL_EXPORTER_OTLP_TRACES_PROTOCOL");
        Assumptions.assumeTrue(environmentProtocol == null || environmentProtocol.isBlank());
        Assumptions.assumeTrue(signalProtocol == null || signalProtocol.isBlank());
        System.setProperty(OtelConfig.OTLP_PROTOCOL_PROPERTY, " ");

        assertEquals(OtelConfig.DEFAULT_OTLP_PROTOCOL, OtelConfig.resolveProtocol("traces"));
    }
}
