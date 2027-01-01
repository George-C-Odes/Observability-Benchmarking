package io.github.georgecodes.benchmarking.helidon.se.infra.metrics;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Metrics;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.instrumentation.micrometer.v1_5.OpenTelemetryMeterRegistry;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.autoconfigure.AutoConfiguredOpenTelemetrySdk;
import io.opentelemetry.sdk.common.export.GrpcSenderProvider;
import io.opentelemetry.sdk.resources.Resource;
import lombok.extern.slf4j.Slf4j;

import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.ServiceLoader;
import java.util.stream.Stream;

/**
 * Initializes the OTel SDK via autoconfigure and bridges Micrometer → OTel.
 * <p>
 * All three signal pipelines (traces, metrics, logs) are wired via
 * OTEL_* environment variables and the OTLP/gRPC exporter.
 */
@Slf4j
public final class OtelConfig {

    /** Default OTLP protocol used by the OTel SDK when no override is provided. */
    static final String DEFAULT_OTLP_PROTOCOL = "grpc";

    /** Global system property for the OTLP protocol. */
    static final String OTLP_PROTOCOL_PROPERTY = "otel.exporter.otlp.protocol";

    /** Global environment variable for the OTLP protocol. */
    static final String OTLP_PROTOCOL_ENV = "OTEL_EXPORTER_OTLP_PROTOCOL";

    /** System property used by OTel to choose a gRPC sender implementation. */
    static final String GRPC_SENDER_PROVIDER_PROPERTY = "io.opentelemetry.sdk.common.export.GrpcSenderProvider";

    /** Preferred OkHttp-based gRPC sender provider for OTLP exports. */
    static final String OKHTTP_GRPC_SENDER_PROVIDER =
            "io.opentelemetry.exporter.sender.okhttp.internal.OkHttpGrpcSenderProvider";

    /** Resource attribute that identifies the service. */
    private static final AttributeKey<String> SERVICE_NAME = AttributeKey.stringKey("service.name");

    /** OTLP signal name for traces. */
    private static final String TRACES_SIGNAL = "traces";

    /** OTLP signal name for metrics. */
    private static final String METRICS_SIGNAL = "metrics";

    /** OTLP signal name for logs. */
    private static final String LOGS_SIGNAL = "logs";

    /** Supported OTLP signal names resolved from signal-specific or global protocol settings. */
    private static final List<String> OTLP_SIGNALS = List.of(TRACES_SIGNAL, METRICS_SIGNAL, LOGS_SIGNAL);

    private OtelConfig() {
    }

    /**
     * Creates and registers a global {@link OpenTelemetrySdk} instance
     * using the SDK autoconfigure module. Configuration is driven by
     * OTEL_* environment variables.
     *
     * @param defaultServiceName {@code service.name} to use when no setting provides one
     * @return the initialized {@link OpenTelemetry} instance
     */
    public static OpenTelemetry initialize(String defaultServiceName) {
        configureGrpcSenderProvider();
        OpenTelemetrySdk sdk = AutoConfiguredOpenTelemetrySdk.builder()
                .addResourceCustomizer((resource, _) -> withServiceName(resource, defaultServiceName))
                .setResultAsGlobal()
                .build()
                .getOpenTelemetrySdk();
        log.info("OTel SDK initialized (autoconfigure)");
        return sdk;
    }

    /** Replaces only the SDK's placeholder, so that every way to set the name still works. */
    static Resource withServiceName(Resource resource, String defaultServiceName) {
        String placeholder = Resource.getDefault().getAttribute(SERVICE_NAME);
        return Objects.equals(resource.getAttribute(SERVICE_NAME), placeholder)
                ? resource.merge(Resource.create(Attributes.of(SERVICE_NAME, defaultServiceName)))
                : resource;
    }

    static void configureGrpcSenderProvider() {
        List<String> grpcSignals = OTLP_SIGNALS.stream()
                .filter(signal -> DEFAULT_OTLP_PROTOCOL.equals(resolveProtocol(signal)))
                .toList();

        if (grpcSignals.isEmpty()) {
            log.info("OTLP protocols do not use gRPC sender selection: traces={}, metrics={}, logs={}",
                    resolveProtocol(TRACES_SIGNAL),
                    resolveProtocol(METRICS_SIGNAL),
                    resolveProtocol(LOGS_SIGNAL));
            return;
        }

        if (System.getProperty(GRPC_SENDER_PROVIDER_PROPERTY) == null
                || System.getProperty(GRPC_SENDER_PROVIDER_PROPERTY).isBlank()) {
            System.setProperty(GRPC_SENDER_PROVIDER_PROPERTY, OKHTTP_GRPC_SENDER_PROVIDER);
        }

        List<String> discoveredProviders = discoverGrpcSenderProviders();
        String selectedProvider = System.getProperty(GRPC_SENDER_PROVIDER_PROPERTY);

        log.info("OTLP protocols: traces={}, metrics={}, logs={}",
                resolveProtocol(TRACES_SIGNAL),
                resolveProtocol(METRICS_SIGNAL),
                resolveProtocol(LOGS_SIGNAL));
        log.info("Selected OTel gRPC sender provider: {}", selectedProvider);
        log.info("Discovered OTel gRPC sender providers: {}", discoveredProviders);

        if (!discoveredProviders.contains(selectedProvider)) {
            log.warn("Configured OTel gRPC sender provider '{}' is not discoverable on the classpath",
                    selectedProvider);
        }

        if (discoveredProviders.size() > 1) {
            log.warn("Multiple OTel gRPC sender providers discovered for signals {}: {}. Using {}",
                    grpcSignals,
                    discoveredProviders,
                    selectedProvider);
        }
    }

    static String resolveProtocol(String signal) {
        return Stream.of(
                        System.getProperty("otel.exporter.otlp." + signal + ".protocol"),
                        System.getenv("OTEL_EXPORTER_OTLP_" + signal.toUpperCase(Locale.ROOT) + "_PROTOCOL"),
                        System.getProperty(OTLP_PROTOCOL_PROPERTY),
                        System.getenv(OTLP_PROTOCOL_ENV))
                .filter(value -> value != null && !value.isBlank())
                .map(value -> value.trim().toLowerCase(Locale.ROOT))
                .findFirst()
                .orElse(DEFAULT_OTLP_PROTOCOL);
    }

    static List<String> discoverGrpcSenderProviders() {
        return ServiceLoader.load(GrpcSenderProvider.class)
                .stream()
                .map(provider -> provider.type().getName())
                .sorted()
                .toList();
    }

    /**
     * Bridges Micrometer → OTel MeterProvider.
     * Any Counter/Timer/Gauge recorded via Micrometer flows through
     * the OTel SDK pipeline → PeriodicMetricReader → OtlpGrpcMetricExporter → Alloy.
     *
     * @param openTelemetry the initialized OTel instance
     */
    public static void bridgeMicrometer(OpenTelemetry openTelemetry) {
        MeterRegistry otelRegistry = OpenTelemetryMeterRegistry.builder(openTelemetry).build();
        Metrics.globalRegistry.add(otelRegistry);
        log.info("Micrometer → OTel bridge registered");
    }
}