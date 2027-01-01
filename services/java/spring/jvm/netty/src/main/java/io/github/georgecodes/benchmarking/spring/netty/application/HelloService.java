package io.github.georgecodes.benchmarking.spring.netty.application;

import io.github.georgecodes.benchmarking.spring.netty.application.port.CachePort;
import io.micrometer.core.instrument.Counter;
import lombok.extern.slf4j.Slf4j;
import org.jspecify.annotations.NonNull;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

@Service
@Slf4j
public class HelloService {
    /** Cache port (injected adapter) used to fetch pre-warmed values. */
    private final CachePort cache;

    /** Request counter for the reactive endpoint. */
    private final Counter reactiveCounter;

    public HelloService(CachePort cache, @Qualifier("helloReactiveCounter") Counter reactiveCounter) {
        this.cache = cache;
        this.reactiveCounter = reactiveCounter;
    }

    public @NonNull String reactiveHello(int sleepSeconds, boolean printLog) {
        if (printLog) {
            var currentThread = Thread.currentThread();
            log.info("reactive thread: '{}', isVirtual: '{}'", currentThread, currentThread.isVirtual());
        }
        reactiveCounter.increment();
        if (sleepSeconds > 0) {
            try {
                Thread.sleep(sleepSeconds * 1000L);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        // Quoted here, so that the body is a JSON string without running a serializer per request.
        return "\"Hello from Boot reactive REST " + cache.get("1") + "\"";
    }
}