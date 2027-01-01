package main

import (
	"context"
	"io"
	"log/slog"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/signal"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"hello/internal/config"

	"github.com/gofiber/fiber/v3"
	otelapi "go.opentelemetry.io/otel"
	metricnoop "go.opentelemetry.io/otel/metric/noop"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	tracenoop "go.opentelemetry.io/otel/trace/noop"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// startupEnv configures main to listen on the given port, without telemetry.
func startupEnv(t *testing.T, port string) {
	t.Helper()
	for key, value := range map[string]string{
		"HOST": "127.0.0.1", "PORT": port,
		"CACHE_IMPL": "map", "CACHE_SIZE": "2", "LOG_LEVEL": "info",
		"OTEL_EXPORTER_OTLP_ENDPOINT": "", "OTEL_RESOURCE_ATTRIBUTES": "",
		"OTEL_LOGS_ENABLED": "false", "OTEL_METRICS_ENABLED": "false",
		"OTEL_HTTP_ENABLED": "true", "OTEL_HTTP_TRACES_MODE": "minimal",
		"OTEL_HTTP_SPAN_NAME_MODE": "constant", "OTEL_METRIC_EXPORT_INTERVAL": "15000",
		"PYROSCOPE_ENABLED": "false", "PYROSCOPE_UPLOAD_INTERVAL": "15s",
	} {
		t.Setenv(key, value)
	}
}

// captureStartup isolates the global state that main changes. The returned function reads what
// main wrote to stdout.
func captureStartup(t *testing.T) func() string {
	t.Helper()
	output, err := os.CreateTemp(t.TempDir(), "startup-*.log")
	if err != nil {
		t.Fatal(err)
	}
	previousStdout, previousLogger := os.Stdout, slog.Default()
	previousPropagator := otelapi.GetTextMapPropagator()
	previousMeter, previousTracer := otelapi.GetMeterProvider(), otelapi.GetTracerProvider()
	// Avoid registering instruments on OTel's initial proxy providers: those
	// registrations would follow the providers installed by subsequent tests.
	otelapi.SetMeterProvider(metricnoop.NewMeterProvider())
	otelapi.SetTracerProvider(tracenoop.NewTracerProvider())
	os.Stdout = output
	t.Cleanup(func() {
		os.Stdout = previousStdout
		slog.SetDefault(previousLogger)
		otelapi.SetTextMapPropagator(previousPropagator)
		otelapi.SetMeterProvider(previousMeter)
		otelapi.SetTracerProvider(previousTracer)
		signal.Reset(syscall.SIGINT, syscall.SIGTERM)
		_ = output.Close()
	})
	return func() string {
		// Reads from the start without moving the position at which main writes.
		logs, err := io.ReadAll(io.NewSectionReader(output, 0, math.MaxInt64))
		if err != nil {
			t.Fatal(err)
		}
		return string(logs)
	}
}

// reservePort returns a port that stays in use, so that Listen fails deterministically on Linux
// and Windows.
func reservePort(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("reserve port: %v", err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	return strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
}

// Exercise the real startup and cleanup path without signals or a live collector.
func TestRunReturnsTheBindFailure(t *testing.T) {
	port := reservePort(t)
	startupEnv(t, port)
	logs := captureStartup(t)

	if err := run(); err == nil || !strings.Contains(err.Error(), "serve: ") {
		t.Errorf("run error = %v, want the bind failure", err)
	}
	for _, want := range []string{`"msg":"starting server"`, `"addr":"127.0.0.1:` + port + `"`, `"msg":"server error"`, `"err":`} {
		if !strings.Contains(logs(), want) {
			t.Errorf("startup output missing %s: %s", want, logs())
		}
	}
}

func TestMainExitsWithAnErrorCode(t *testing.T) {
	for name, traceMode := range map[string]string{"bind failure": "minimal", "invalid settings": "unknown"} {
		t.Run(name, func(t *testing.T) {
			startupEnv(t, reservePort(t))
			t.Setenv("OTEL_HTTP_TRACES_MODE", traceMode)
			logs := captureStartup(t)
			slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
			var exitCodes []int
			exitProcess = func(code int) { exitCodes = append(exitCodes, code) }
			t.Cleanup(func() { exitProcess = os.Exit })

			main()
			if !slices.Equal(exitCodes, []int{1}) {
				t.Errorf("exit codes = %v, want one exit with 1", exitCodes)
			}
			if !strings.Contains(logs(), `"msg":"service failed"`) {
				t.Errorf("the failure is not logged: %s", logs())
			}
		})
	}
}

func TestRunSendsLogsToStdoutAndTheCollector(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	calls := make(chan string, 100)
	collector := grpc.NewServer(grpc.UnknownServiceHandler(func(_ any, stream grpc.ServerStream) error {
		method, _ := grpc.MethodFromServerStream(stream)
		calls <- method
		// Not retried by the exporter, so that the shutdown stays fast.
		return status.Error(codes.Unimplemented, "test collector")
	}))
	go func() { _ = collector.Serve(listener) }()
	t.Cleanup(collector.Stop)

	startupEnv(t, reservePort(t))
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", listener.Addr().String())
	t.Setenv("OTEL_LOGS_ENABLED", "true")
	logs := captureStartup(t)

	if err := run(); err == nil || !strings.Contains(err.Error(), "serve: ") {
		t.Fatalf("run error = %v, want the bind failure", err)
	}
	if !strings.Contains(logs(), `"msg":"starting server"`) {
		t.Errorf("logs are missing on stdout: %s", logs())
	}
	select {
	case method := <-calls:
		if method != "/opentelemetry.proto.collector.logs.v1.LogsService/Export" {
			t.Errorf("collector call = %s, want a log export", method)
		}
	default:
		t.Error("no logs reached the collector")
	}
}

func TestRunRejectsInvalidSettings(t *testing.T) {
	for _, tc := range []struct{ key, value, want string }{
		{"OTEL_HTTP_TRACES_MODE", "unknown", "load configuration"},
		{"OTEL_EXPORTER_OTLP_ENDPOINT", "http://", "set up telemetry"},
		{"CACHE_IMPL", "unknown", "create cache"},
	} {
		t.Run(tc.key, func(t *testing.T) {
			startupEnv(t, "0")
			t.Setenv(tc.key, tc.value)
			logs := captureStartup(t)
			if err := run(); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("run error = %v, want %q", err, tc.want)
			}
			if strings.Contains(logs(), "starting server") {
				t.Error("the server was started with invalid settings")
			}
		})
	}
}

func TestRunStopsGracefullyOnSigterm(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows cannot send SIGTERM to a process")
	}
	free, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := strconv.Itoa(free.Addr().(*net.TCPAddr).Port)
	if err := free.Close(); err != nil {
		t.Fatal(err)
	}
	startupEnv(t, port)
	logs := captureStartup(t)
	// Until run listens for the signal itself, it would end the test process.
	guard := make(chan os.Signal, 1)
	signal.Notify(guard, syscall.SIGTERM)

	self, err := os.FindProcess(os.Getpid())
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- run() }()
	ready := false
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if !ready {
			base := "http://127.0.0.1:" + port
			ready = respondsOK(base+"/healthz") && respondsOK(base+"/readyz") && respondsOK(base+"/livez")
			continue
		}
		if err := self.Signal(syscall.SIGTERM); err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("run: %v", err)
			}
			if !strings.Contains(logs(), `"msg":"shutdown signal received"`) {
				t.Errorf("the signal was not logged: %s", logs())
			}
			return
		case <-time.After(time.Second):
		}
	}
	t.Fatalf("the server did not start and stop in time (ready: %v): %s", ready, logs())
}

func respondsOK(url string) bool {
	client := http.Client{Timeout: time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return false
	}
	_ = resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func TestSetupHTTPInstrumentation(t *testing.T) {
	cases := []struct {
		name        string
		enabled     bool
		traces      bool
		metrics     bool
		propagation bool
		ignore      []string
		wantSpans   int
		wantMetrics bool
	}{
		{name: "disabled", traces: true, metrics: true, propagation: true},
		{name: "signals disabled", enabled: true},
		{name: "traces only", enabled: true, traces: true, propagation: true, wantSpans: 1},
		{name: "metrics only", enabled: true, metrics: true, propagation: true, wantMetrics: true},
		{name: "both signals", enabled: true, traces: true, metrics: true, propagation: true, wantSpans: 1, wantMetrics: true},
		{name: "propagation disabled", enabled: true, traces: true, metrics: true, wantSpans: 1, wantMetrics: true},
		{name: "exact ignored path", enabled: true, traces: true, metrics: true, propagation: true, ignore: []string{" /hello/virtual ", "", "   "}},
		{name: "glob ignored path", enabled: true, traces: true, metrics: true, propagation: true, ignore: []string{" /hello/* "}},
	}

	for _, mode := range []string{"otelfiber", "minimal"} {
		for _, tc := range cases {
			t.Run(mode+"/"+tc.name, func(t *testing.T) {
				cfg := config.Config{
					Port:                   8080,
					HTTPMiddlewareEnabled:  tc.enabled,
					HTTPTracesEnabled:      tc.traces,
					HTTPMetricsEnabled:     tc.metrics,
					HTTPPropagationEnabled: tc.propagation,
					HTTPIgnorePaths:        tc.ignore,
					HTTPTracesMode:         mode,
					HTTPSpanNameMode:       "constant",
				}
				testHTTPInstrumentation(t, cfg, tc.wantSpans, tc.wantMetrics)
			})
		}
	}
}

func testHTTPInstrumentation(t *testing.T, cfg config.Config, wantSpans int, wantMetrics bool) {
	t.Helper()
	recorder := tracetest.NewSpanRecorder()
	tp := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder))
	reader := sdkmetric.NewManualReader()
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))
	previousTracer := otelapi.GetTracerProvider()
	previousMeter := otelapi.GetMeterProvider()
	otelapi.SetTracerProvider(tp)
	otelapi.SetMeterProvider(mp)
	t.Cleanup(func() {
		otelapi.SetTracerProvider(previousTracer)
		otelapi.SetMeterProvider(previousMeter)
		if err := tp.Shutdown(context.Background()); err != nil {
			t.Errorf("tracer shutdown: %v", err)
		}
		if err := mp.Shutdown(context.Background()); err != nil {
			t.Errorf("meter shutdown: %v", err)
		}
	})

	app := fiber.New()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	if err := setupHTTPInstrumentation(app, cfg, logger); err != nil {
		t.Fatalf("setupHTTPInstrumentation: %v", err)
	}
	app.Get("/hello/virtual", func(c fiber.Ctx) error {
		return c.SendString("hello virtual")
	})
	req := httptest.NewRequest(http.MethodGet, "/hello/virtual", nil)
	req.Header.Set("traceparent", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")
	resp, err := app.Test(req)
	if err != nil {
		t.Fatalf("app.Test: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read response: %v", err)
	}
	if resp.StatusCode != http.StatusOK || string(body) != "hello virtual" {
		t.Fatalf("unexpected response: status=%d body=%q", resp.StatusCode, body)
	}

	if got := resp.Header.Get("traceparent"); got != "" {
		t.Errorf("response has a traceparent header: %q", got)
	}
	assertHTTPSpans(t, recorder.Ended(), wantSpans, cfg.HTTPPropagationEnabled)
	var collected metricdata.ResourceMetrics
	if err := reader.Collect(context.Background(), &collected); err != nil {
		t.Fatalf("collect metrics: %v", err)
	}
	if gotMetrics := len(collected.ScopeMetrics) > 0; gotMetrics != wantMetrics {
		t.Fatalf("HTTP metrics present = %v, want %v", gotMetrics, wantMetrics)
	}
}

func assertHTTPSpans(t *testing.T, spans []sdktrace.ReadOnlySpan, wantSpans int, propagationEnabled bool) {
	t.Helper()
	if len(spans) != wantSpans {
		t.Fatalf("recorded %d spans, want %d", len(spans), wantSpans)
	}
	for _, span := range spans {
		if span.Name() != "http.request" {
			t.Errorf("span name = %q, want http.request", span.Name())
		}
		if span.Parent().IsValid() != propagationEnabled {
			t.Errorf("parent validity = %v, want %v", span.Parent().IsValid(), propagationEnabled)
		}
		if propagationEnabled && span.Parent().SpanID().String() != "00f067aa0ba902b7" {
			t.Errorf("unexpected parent span: %s", span.Parent().SpanID())
		}
	}
}

func TestSetupHTTPInstrumentationInvalidMode(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.Config{HTTPMiddlewareEnabled: true, HTTPTracesMode: "invalid"}
	err := setupHTTPInstrumentation(fiber.New(), cfg, logger)
	if err == nil || err.Error() != "invalid OTEL_HTTP_TRACES_MODE" {
		t.Fatalf("expected invalid mode error, got %v", err)
	}

	cfg.HTTPMiddlewareEnabled = false
	if err := setupHTTPInstrumentation(fiber.New(), cfg, logger); err != nil {
		t.Fatalf("disabled instrumentation should bypass mode selection: %v", err)
	}
}
