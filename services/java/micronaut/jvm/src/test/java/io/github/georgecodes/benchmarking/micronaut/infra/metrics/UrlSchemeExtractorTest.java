package io.github.georgecodes.benchmarking.micronaut.infra.metrics;

import io.micronaut.http.HttpRequest;
import io.micronaut.http.HttpResponse;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.context.Context;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class UrlSchemeExtractorTest {

    @Test
    void addsTheSchemeThatTheRequestLineLacks() {
        HttpRequest<Object> request = HttpRequest.GET("/hello/platform");
        var attributes = Attributes.builder();
        var extractor = new UrlSchemeExtractor();

        extractor.onStart(attributes, Context.root(), request);
        extractor.onEnd(attributes, Context.root(), request, HttpResponse.ok(), null);

        assertEquals("{url.scheme=\"http\"}", attributes.build().toString());
    }
}
