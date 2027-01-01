package io.github.georgecodes.benchmarking.helidon.se.infra;

import io.helidon.http.HeaderNames;
import io.helidon.tracing.Span;
import io.helidon.tracing.config.SpanTracingConfig;
import io.helidon.webserver.http.RoutingRequest;
import io.helidon.webserver.http.RoutingResponse;
import io.helidon.webserver.observe.tracing.TracingSemanticConventions;

/**
 * Names the server span and its attributes after the current OpenTelemetry HTTP conventions, like
 * the other benchmark services.
 * <p>
 * Helidon's default uses the names from before 2023. Its
 * {@code helidon-webserver-observe-telemetry-tracing} module leaves the route out of the span name
 * and still adds {@code net.host.*}.
 */
final class HttpSpanConventions implements TracingSemanticConventions {

    /** Current request. */
    private final RoutingRequest request;
    /** Response of the current request. */
    private final RoutingResponse response;

    HttpSpanConventions(SpanTracingConfig ignoredConfig, String ignoredSocket,
                        RoutingRequest request, RoutingResponse response) {
        this.request = request;
        this.response = response;
    }

    @Override
    public String spanName() {
        // Helidon knows the route only after routing; addRoute completes the name.
        return request.prologue().method().text();
    }

    @Override
    public void beforeStart(Span.Builder<?> span) {
        var uri = request.requestedUri();
        span.kind(Span.Kind.SERVER)
                .tag("http.request.method", request.prologue().method().text())
                .tag("url.path", uri.path().path())
                .tag("url.scheme", uri.scheme())
                .tag("server.address", uri.host())
                .tag("server.port", uri.port())
                .tag("client.address", request.remotePeer().host())
                .tag("network.protocol.version", request.prologue().protocolVersion());
        if (!request.query().isEmpty()) {
            span.tag("url.query", request.query().rawValue());
        }
        request.headers().first(HeaderNames.USER_AGENT)
                .ifPresent(agent -> span.tag("user_agent.original", agent));
    }

    @Override
    public void beforeEnd(Span span) {
        int status = response.status().code();
        span.tag("http.response.status_code", status);
        addRoute(span);
        if (status >= 500) {
            span.status(Span.Status.ERROR);
            span.tag("error.type", Integer.toString(status));
        }
    }

    @Override
    public void beforeEnd(Span span, Exception failure) {
        addRoute(span);
        span.tag("error.type", failure.getClass().getName());
    }

    /** Uses the matched route and never the path, because span names become metric labels. */
    private void addRoute(Span span) {
        request.matchingPattern().ifPresent(route -> {
            span.tag("http.route", route);
            span.unwrap(io.opentelemetry.api.trace.Span.class).updateName(spanName() + " " + route);
        });
    }
}
