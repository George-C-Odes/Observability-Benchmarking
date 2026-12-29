package otel

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"hello/internal/config"

	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

func TestGrpcTarget(t *testing.T) {
	for _, tc := range []struct{ endpoint, want, wantErr string }{
		{endpoint: "collector:4317", want: "collector:4317"},
		{endpoint: " collector:4317 ", want: "collector:4317"},
		{endpoint: "https://collector.example:4317", want: "collector.example:4317"},
		{endpoint: "   ", wantErr: "empty OTLP endpoint"},
		{endpoint: "http://", wantErr: "missing host"},
		{endpoint: "http://%zz:4317/", wantErr: "invalid OTLP endpoint URL"},
	} {
		target, err := grpcTarget(tc.endpoint)
		if tc.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("grpcTarget(%q) error = %v, want %q", tc.endpoint, err, tc.wantErr)
			}
			continue
		}
		if err != nil || target != tc.want {
			t.Errorf("grpcTarget(%q) = %q, %v; want %q", tc.endpoint, target, err, tc.want)
		}
	}
}

func TestNewOTLPConn(t *testing.T) {
	for _, insecure := range []bool{true, false} {
		conn, err := newOTLPConn("collector:4317", insecure)
		if err != nil {
			t.Fatalf("newOTLPConn(%v): %v", insecure, err)
		}
		if err := conn.Close(); err != nil {
			t.Fatalf("conn.Close(%v): %v", insecure, err)
		}
	}
}

func TestTraceSamplerAndClamp(t *testing.T) {
	if got := clamp01(-0.5); got != 0 {
		t.Fatalf("clamp01 negative = %v", got)
	}
	if got := clamp01(1.5); got != 1 {
		t.Fatalf("clamp01 >1 = %v", got)
	}
	if got := clamp01(0.25); got != 0.25 {
		t.Fatalf("clamp01 in range = %v", got)
	}

	cases := []struct {
		name string
		cfg  config.Config
		want string
	}{
		{name: "default", cfg: config.Config{}, want: "ParentBased{root:AlwaysOnSampler"},
		{name: "always off", cfg: config.Config{TracesSampler: "always_off"}, want: "AlwaysOffSampler"},
		{name: "ratio", cfg: config.Config{TracesSampler: "traceidratio", TracesSamplerArg: 2}, want: "TraceIDRatioBased{1}"},
		{name: "parent ratio", cfg: config.Config{TracesSampler: "parentbased_traceidratio", TracesSamplerArg: -1}, want: "ParentBased{root:TraceIDRatioBased{0}"},
		{name: "unknown fallback", cfg: config.Config{TracesSampler: "mystery"}, want: "ParentBased{root:AlwaysOnSampler"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			desc := traceSampler(tc.cfg).Description()
			if !strings.Contains(desc, tc.want) {
				t.Fatalf("traceSampler description %q does not contain %q", desc, tc.want)
			}
		})
	}
}

func TestProfileTypes(t *testing.T) {
	got := profileTypes([]string{"cpu", "alloc", "inuse", "goroutines", "mutex", "block", "unknown"})
	if len(got) != 10 {
		t.Fatalf("unexpected profileTypes length: %d", len(got))
	}
	if fallback := profileTypes([]string{"unknown"}); len(fallback) != 1 {
		t.Fatalf("expected CPU fallback, got %#v", fallback)
	}
}

func TestSlogPyroscopeLogger(t *testing.T) {
	var buf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	pyLogger := &slogPyroscopeLogger{logger: logger}

	pyLogger.Infof("hello %s", "info")
	pyLogger.Debugf("hello %s", "debug")
	pyLogger.Errorf("hello %s", "error")

	output := buf.String()
	for _, snippet := range []string{"hello info", "hello debug", "hello error"} {
		if !strings.Contains(output, snippet) {
			t.Fatalf("expected log output to contain %q, got %q", snippet, output)
		}
	}
}

func TestSetupDisabledAndInvalid(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))

	tel, err := Setup(context.Background(), config.Config{}, logger)
	if err != nil {
		t.Fatalf("Setup disabled: %v", err)
	}
	if tel.Enabled {
		t.Fatal("expected telemetry to be disabled when endpoint is empty")
	}
	if err := tel.Shutdown(context.Background()); err != nil {
		t.Fatalf("disabled shutdown: %v", err)
	}

	for endpoint, want := range map[string]string{
		"http://":           "missing host",
		"collector%zz:4317": "create OTLP connection",
	} {
		_, err = Setup(context.Background(), config.Config{OtelEndpoint: endpoint}, logger)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("Setup with endpoint %q: error = %v, want %q", endpoint, err, want)
		}
	}
}

func TestSetupRejectsMalformedResourceAttributes(t *testing.T) {
	t.Setenv("OTEL_RESOURCE_ATTRIBUTES", "deployment.environment")
	logger := slog.New(slog.DiscardHandler)
	if _, err := Setup(context.Background(), config.Config{}, logger); err == nil ||
		!strings.Contains(err.Error(), "create resource") {
		t.Fatalf("Setup error = %v, want a resource error", err)
	}
}

func TestSetupEnabledWithoutNetwork(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(&bytes.Buffer{}, &slog.HandlerOptions{Level: slog.LevelDebug}))
	cfg := config.Config{
		OtelEndpoint:            "localhost:4317",
		OtelInsecure:            true,
		MetricsEnabled:          false,
		MetricsExportInterval:   15,
		LogsEnabled:             false,
		PyroscopeEnabled:        false,
		TracesSampler:           "always_on",
		HTTPTracesMode:          "minimal",
		HTTPSpanNameMode:        "constant",
		PyroscopeProfileTypes:   []string{"cpu"},
		PyroscopeUploadInterval: 15,
	}

	tel, err := Setup(context.Background(), cfg, logger)
	if err != nil {
		t.Fatalf("Setup enabled: %v", err)
	}
	if !tel.Enabled {
		t.Fatal("expected enabled telemetry")
	}
	if tel.OtelLogHandler != nil {
		t.Fatal("did not expect OTLP log handler when logs are disabled")
	}
	if err := tel.Shutdown(context.Background()); err != nil {
		t.Fatalf("shutdown: %v", err)
	}
}

func TestSetupLogsEnabled(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))
	cfg := config.Config{
		OtelEndpoint:            "localhost:4317",
		OtelInsecure:            true,
		MetricsEnabled:          false,
		MetricsExportInterval:   15,
		LogsEnabled:             true,
		PyroscopeEnabled:        false,
		TracesSampler:           "always_on",
		HTTPTracesMode:          "minimal",
		HTTPSpanNameMode:        "constant",
		PyroscopeProfileTypes:   []string{"cpu"},
		PyroscopeUploadInterval: 15,
	}

	tel, err := Setup(context.Background(), cfg, logger)
	if err != nil {
		t.Fatalf("Setup logs enabled: %v", err)
	}
	if tel.OtelLogHandler == nil {
		t.Fatal("expected OTLP log handler when logs are enabled")
	}
	if err := tel.Shutdown(context.Background()); err != nil {
		t.Fatalf("shutdown: %v", err)
	}
}

func TestSetupMetricsEnabled(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))
	cfg := config.Config{
		OtelEndpoint:            "localhost:4317",
		OtelInsecure:            true,
		MetricsEnabled:          true,
		MetricsExportInterval:   25 * time.Millisecond,
		LogsEnabled:             false,
		PyroscopeEnabled:        false,
		TracesSampler:           "always_on",
		HTTPTracesMode:          "minimal",
		HTTPSpanNameMode:        "constant",
		PyroscopeProfileTypes:   []string{"cpu"},
		PyroscopeUploadInterval: 15 * time.Second,
	}

	tel, err := Setup(context.Background(), cfg, logger)
	if err != nil {
		t.Fatalf("Setup metrics enabled: %v", err)
	}
	if !tel.Enabled {
		t.Fatal("expected enabled telemetry")
	}
}

func TestSetupPyroscopeFailureFallsBack(t *testing.T) {
	originalServiceName, serviceSet := os.LookupEnv("OTEL_SERVICE_NAME")
	if err := os.Setenv("OTEL_SERVICE_NAME", "go-test"); err != nil {
		t.Fatalf("Setenv OTEL_SERVICE_NAME: %v", err)
	}
	defer func() {
		if serviceSet {
			_ = os.Setenv("OTEL_SERVICE_NAME", originalServiceName)
		} else {
			_ = os.Unsetenv("OTEL_SERVICE_NAME")
		}
	}()

	logger := slog.New(slog.NewTextHandler(&bytes.Buffer{}, &slog.HandlerOptions{Level: slog.LevelDebug}))
	cfg := config.Config{
		OtelEndpoint:             "localhost:4317",
		OtelInsecure:             true,
		MetricsEnabled:           false,
		MetricsExportInterval:    15 * time.Second,
		LogsEnabled:              false,
		PyroscopeEnabled:         true,
		PyroscopeServerAddress:   "://bad-address",
		PyroscopeApplicationName: "go-test",
		PyroscopeProfileTypes:    []string{"cpu"},
		PyroscopeUploadInterval:  15 * time.Second,
		PyroscopeLogLevel:        "info",
		TracesSampler:            "always_on",
		HTTPTracesMode:           "minimal",
		HTTPSpanNameMode:         "constant",
	}

	tel, err := Setup(context.Background(), cfg, logger)
	if err != nil {
		t.Fatalf("Setup pyroscope failure fallback: %v", err)
	}
	if !tel.Enabled {
		t.Fatal("expected enabled telemetry even when pyroscope start fails")
	}
	if err := tel.Shutdown(context.Background()); err != nil {
		t.Fatalf("shutdown: %v", err)
	}
}

func TestShutdownAllReverseOrderAndErrors(t *testing.T) {
	firstErr := errors.New("first shutdown failed")
	lastErr := errors.New("last shutdown failed")
	var order []int
	shutdowns := []func(context.Context) error{
		func(context.Context) error {
			order = append(order, 1)
			return firstErr
		},
		func(context.Context) error {
			order = append(order, 2)
			return nil
		},
		func(context.Context) error {
			order = append(order, 3)
			return lastErr
		},
	}

	err := shutdownAll(context.Background(), shutdowns)
	if !slices.Equal(order, []int{3, 2, 1}) {
		t.Fatalf("unexpected shutdown order: %v", order)
	}
	if !errors.Is(err, firstErr) || !errors.Is(err, lastErr) {
		t.Fatalf("expected both shutdown errors, got %v", err)
	}
	if err := shutdownAll(context.Background(), nil); err != nil {
		t.Fatalf("empty shutdown: %v", err)
	}
}

func TestTraceSamplerDecisions(t *testing.T) {
	sampledParent := trace.ContextWithRemoteSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{
		TraceID:    trace.TraceID{1},
		SpanID:     trace.SpanID{1},
		TraceFlags: trace.FlagsSampled,
		Remote:     true,
	}))
	unsampledParent := trace.ContextWithRemoteSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{
		TraceID: trace.TraceID{1},
		SpanID:  trace.SpanID{1},
		Remote:  true,
	}))
	for _, tc := range []struct {
		name    string
		sampler string
		ratio   float64
		parent  context.Context
		want    sdktrace.SamplingDecision
	}{
		{name: "parent off drops roots", sampler: "parentbased_always_off", parent: context.Background(), want: sdktrace.Drop},
		{name: "parent off preserves sampled parent", sampler: "parentbased_always_off", parent: sampledParent, want: sdktrace.RecordAndSample},
		{name: "parent on respects unsampled parent", sampler: "parentbased_always_on", parent: unsampledParent, want: sdktrace.Drop},
		{name: "always on ignores unsampled parent", sampler: " ALWAYS_ON ", parent: unsampledParent, want: sdktrace.RecordAndSample},
		{name: "always off ignores sampled parent", sampler: "always_off", parent: sampledParent, want: sdktrace.Drop},
		{name: "zero ratio drops roots", sampler: "traceidratio", ratio: 0, parent: context.Background(), want: sdktrace.Drop},
		{name: "full ratio samples roots", sampler: "traceidratio", ratio: 1, parent: context.Background(), want: sdktrace.RecordAndSample},
		{name: "zero parent ratio preserves sampled parent", sampler: "parentbased_traceidratio", parent: sampledParent, want: sdktrace.RecordAndSample},
		{name: "unknown sampler keeps roots", sampler: "unknown", parent: context.Background(), want: sdktrace.RecordAndSample},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sampler := traceSampler(config.Config{TracesSampler: tc.sampler, TracesSamplerArg: tc.ratio})
			result := sampler.ShouldSample(sdktrace.SamplingParameters{
				ParentContext: tc.parent,
				TraceID:       trace.TraceID{1},
				Name:          "http.request",
				Kind:          trace.SpanKindServer,
			})
			if result.Decision != tc.want {
				t.Errorf("sampling decision = %v, want %v", result.Decision, tc.want)
			}
		})
	}
}
