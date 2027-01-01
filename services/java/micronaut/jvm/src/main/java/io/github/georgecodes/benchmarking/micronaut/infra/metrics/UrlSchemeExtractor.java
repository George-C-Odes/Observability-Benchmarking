package io.github.georgecodes.benchmarking.micronaut.infra.metrics;

import io.micronaut.http.HttpRequest;
import io.micronaut.http.HttpResponse;
import io.micronaut.tracing.opentelemetry.instrument.http.server.MicronautHttpServerTelemetryFactory.Server;
import io.opentelemetry.api.common.AttributesBuilder;
import io.opentelemetry.context.Context;
import io.opentelemetry.instrumentation.api.instrumenter.AttributesExtractor;
import io.opentelemetry.semconv.UrlAttributes;
import jakarta.inject.Singleton;
import org.jspecify.annotations.Nullable;

/**
 * Adds the required {@code url.scheme} attribute to the HTTP server span and metric.
 *
 * <p>Micronaut reads the scheme from the request line, where a client sends the path only.
 */
@Singleton
@Server
final class UrlSchemeExtractor implements AttributesExtractor<HttpRequest<Object>, HttpResponse<Object>> {

    @Override
    public void onStart(AttributesBuilder attributes, Context parent, HttpRequest<Object> request) {
        attributes.put(UrlAttributes.URL_SCHEME, request.isSecure() ? "https" : "http");
    }

    @Override
    public void onEnd(AttributesBuilder attributes, Context context, HttpRequest<Object> request,
                      @Nullable HttpResponse<Object> response, @Nullable Throwable error) {
        // The scheme is known at the start.
    }
}
