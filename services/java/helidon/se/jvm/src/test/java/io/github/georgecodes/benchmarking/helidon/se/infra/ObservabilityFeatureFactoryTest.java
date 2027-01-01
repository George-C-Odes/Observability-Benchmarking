package io.github.georgecodes.benchmarking.helidon.se.infra;

import io.helidon.config.Config;
import io.helidon.webserver.WebServer;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.propagation.ContextPropagators;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.common.CompletableResultCode;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.data.SpanData;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ObservabilityFeatureFactoryTest {

    private static final String TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";

    private final RecordingExporter exporter = new RecordingExporter();
    private final SdkTracerProvider tracerProvider = SdkTracerProvider.builder()
            .addSpanProcessor(SimpleSpanProcessor.create(exporter))
            .build();
    private WebServer server;

    @BeforeEach
    void startServer() {
        OpenTelemetry sdk = OpenTelemetrySdk.builder()
                .setTracerProvider(tracerProvider)
                .setPropagators(ContextPropagators.create(W3CTraceContextPropagator.getInstance()))
                .build();
        server = WebServer.builder()
                .port(0)
                .host("127.0.0.1")
                .addFeature(ObservabilityFeatureFactory.create("test", Config.create(), sdk))
                .routing(routing -> routing
                        .get("/hello/virtual", (_, res) -> res.send("hello"))
                        .get("/unavailable", (_, res) -> res.status(503).send())
                        .get("/broken", (_, _) -> {
                            throw new IllegalStateException("broken");
                        }))
                .build()
                .start();
    }

    @AfterEach
    void stopServer() {
        server.stop();
        tracerProvider.close();
    }

    @Test
    void recordsOneServerSpanWithTheCurrentNames() throws Exception {
        assertEquals("hello", get("/hello/virtual", "01"));

        SpanData span = exporter.spans.poll(5, TimeUnit.SECONDS);
        assertNotNull(span);
        assertEquals("GET /hello/virtual", span.getName());
        assertEquals(SpanKind.SERVER, span.getKind());
        assertEquals(TRACE, span.getTraceId());
        assertEquals("GET", span.getAttributes().get(AttributeKey.stringKey("http.request.method")));
        assertEquals("/hello/virtual", span.getAttributes().get(AttributeKey.stringKey("http.route")));
        assertEquals(200L, span.getAttributes().get(AttributeKey.longKey("http.response.status_code")));
        Set<String> names = span.getAttributes().asMap().keySet().stream()
                .map(AttributeKey::getKey)
                .collect(Collectors.toSet());
        assertEquals(Set.of("http.request.method", "http.response.status_code", "http.route",
                "url.path", "url.scheme", "server.address", "server.port", "client.address",
                "network.protocol.version", "user_agent.original"), names);
        assertTrue(exporter.spans.isEmpty(), () -> "unexpected spans: " + exporter.spans);
    }

    @Test
    void honoursAnUnsampledParent() throws Exception {
        get("/hello/virtual", "00");
        get("/hello/virtual", "01");

        // The second request proves that the first one had the time to export a span.
        assertNotNull(exporter.spans.poll(5, TimeUnit.SECONDS));
        assertTrue(exporter.spans.isEmpty(), () -> "unexpected spans: " + exporter.spans);
    }

    @Test
    void recordsServerErrorsAndTheQuery() throws Exception {
        get("/unavailable?sleep=0", "01");
        SpanData unavailable = exporter.spans.poll(5, TimeUnit.SECONDS);
        assertNotNull(unavailable);
        assertEquals(StatusCode.ERROR, unavailable.getStatus().getStatusCode());
        assertEquals(503L, unavailable.getAttributes().get(AttributeKey.longKey("http.response.status_code")));
        assertEquals("/unavailable", unavailable.getAttributes().get(AttributeKey.stringKey("url.path")));
        assertEquals("sleep=0", unavailable.getAttributes().get(AttributeKey.stringKey("url.query")));

        get("/broken", "01");
        SpanData broken = exporter.spans.poll(5, TimeUnit.SECONDS);
        assertNotNull(broken);
        assertEquals("GET /broken", broken.getName());
        assertEquals(StatusCode.ERROR, broken.getStatus().getStatusCode());
        assertEquals("500",
                broken.getAttributes().get(AttributeKey.stringKey("error.type")));
    }

    @Test
    void unmatchedPathsStayOutOfTheSpanName() throws Exception {
        get("/unknown/1", "01");

        SpanData span = exporter.spans.poll(5, TimeUnit.SECONDS);
        assertNotNull(span);
        assertEquals("GET", span.getName());
        assertNull(span.getAttributes().get(AttributeKey.stringKey("http.route")));
        assertEquals("/unknown/1", span.getAttributes().get(AttributeKey.stringKey("url.path")));
    }

    private String get(String path, String flags) throws IOException, InterruptedException {
        HttpRequest request = HttpRequest.newBuilder(
                        URI.create("http://127.0.0.1:" + server.port() + path))
                .header("traceparent", "00-" + TRACE + "-00f067aa0ba902b7-" + flags)
                .build();
        try (HttpClient client = HttpClient.newHttpClient()) {
            return client.send(request, HttpResponse.BodyHandlers.ofString()).body();
        }
    }

    private static final class RecordingExporter implements SpanExporter {
        private final BlockingQueue<SpanData> spans = new LinkedBlockingQueue<>();

        @Override
        public CompletableResultCode export(Collection<SpanData> batch) {
            spans.addAll(List.copyOf(batch));
            return CompletableResultCode.ofSuccess();
        }

        @Override
        public CompletableResultCode flush() {
            return CompletableResultCode.ofSuccess();
        }

        @Override
        public CompletableResultCode shutdown() {
            return CompletableResultCode.ofSuccess();
        }
    }
}
