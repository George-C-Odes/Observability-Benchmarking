package otel

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"hello/internal/config"

	"github.com/gofiber/fiber/v3"
	otelapi "go.opentelemetry.io/otel"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"google.golang.org/grpc"
)

// rawCodec passes the OTLP messages on undecoded. The tests only look for names inside them.
type rawCodec struct{}

func (rawCodec) Marshal(v any) ([]byte, error) { return *v.(*[]byte), nil }
func (rawCodec) Unmarshal(data []byte, v any) error {
	*v.(*[]byte) = bytes.Clone(data)
	return nil
}
func (rawCodec) Name() string { return "raw" }

// collector accepts every OTLP export and keeps what it received for each service.
type collector struct {
	mu       sync.Mutex
	received map[string][]byte
}

func (c *collector) handle(_ any, stream grpc.ServerStream) error {
	method, _ := grpc.MethodFromServerStream(stream)
	var message []byte
	if err := stream.RecvMsg(&message); err != nil {
		return err
	}
	c.mu.Lock()
	c.received[method] = append(c.received[method], message...)
	c.mu.Unlock()
	// An empty message is a valid response that reports full success.
	return stream.SendMsg(&[]byte{})
}

func (c *collector) got(signal, name string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	method := "/opentelemetry.proto.collector." + signal + "Service/Export"
	return bytes.Contains(c.received[method], []byte(name))
}

func startCollector(t *testing.T) (*collector, string) {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	c := &collector{received: map[string][]byte{}}
	server := grpc.NewServer(grpc.ForceServerCodec(rawCodec{}), grpc.UnknownServiceHandler(c.handle))
	served := make(chan error, 1)
	go func() { served <- server.Serve(listener) }()
	t.Cleanup(func() {
		server.Stop()
		if err := <-served; err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			t.Errorf("collector: %v", err)
		}
	})
	return c, listener.Addr().String()
}

// restoreProviders keeps the global providers of this test from leaking into the others.
func restoreProviders(t *testing.T) {
	t.Helper()
	tracer, meter := otelapi.GetTracerProvider(), otelapi.GetMeterProvider()
	t.Cleanup(func() {
		otelapi.SetTracerProvider(tracer)
		otelapi.SetMeterProvider(meter)
	})
}

func shutdown(t *testing.T, tel *Telemetry) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := tel.Shutdown(ctx); err != nil {
		t.Fatalf("shutdown: %v", err)
	}
}

// encodedAttribute returns the protobuf encoding of a short string attribute (KeyValue message).
func encodedAttribute(key, value string) string {
	field := func(tag byte, data string) string { return string([]byte{tag, byte(len(data))}) + data }
	return field(0x0a, key) + field(0x12, field(0x0a, value))
}

func TestShutdownExportsAllSignals(t *testing.T) {
	t.Setenv("OTEL_SERVICE_NAME", "go-export-test")
	for _, optional := range []bool{true, false} {
		restoreProviders(t)
		received, address := startCollector(t)
		tel, err := Setup(context.Background(), config.Config{
			OtelEndpoint: address, OtelInsecure: true, TracesSampler: "always_on",
			// Long enough that only the shutdown exports.
			MetricsEnabled: true, MetricsExportInterval: time.Hour,
			RuntimeMetricsEnabled: optional, GoScheduleMetricsEnabled: optional,
			LogsEnabled: true,
		}, slog.New(slog.DiscardHandler))
		if err != nil {
			t.Fatalf("Setup: %v", err)
		}

		ctx, span := otelapi.Tracer("test").Start(context.Background(), "exported-span")
		slog.New(tel.OtelLogHandler).InfoContext(ctx, "exported-log")
		span.End()
		counter, err := otelapi.Meter("test").Int64Counter("exported.counter")
		if err != nil {
			t.Fatal(err)
		}
		counter.Add(ctx, 1)
		for _, name := range []string{
			"http.server.request.duration", "http.server.request.body.size", "http.server.response.body.size",
		} {
			histogram, err := otelapi.Meter("test").Float64Histogram(name)
			if err != nil {
				t.Fatal(err)
			}
			histogram.Record(ctx, 1)
		}
		active, err := otelapi.Meter("test").Int64UpDownCounter("http.server.active_requests")
		if err != nil {
			t.Fatal(err)
		}
		active.Add(ctx, 1)
		shutdown(t, tel)

		for _, tc := range []struct {
			signal, name string
			want         bool
		}{
			{"trace.v1.Trace", "exported-span", true},
			{"trace.v1.Trace", "go-export-test", true},
			{"trace.v1.Trace", encodedAttribute("webengine.name", "Fiber"), true},
			{"trace.v1.Trace", encodedAttribute("webengine.version", fiber.Version), true},
			{"logs.v1.Logs", "exported-log", true},
			{"metrics.v1.Metrics", "exported.counter", true},
			{"metrics.v1.Metrics", "http.server.request.duration", true},
			{"metrics.v1.Metrics", "http.server.request.body.size", false},
			{"metrics.v1.Metrics", "http.server.response.body.size", false},
			{"metrics.v1.Metrics", "http.server.active_requests", false},
			{"metrics.v1.Metrics", "go.goroutine.count", optional},
			{"metrics.v1.Metrics", "go.schedule.duration", optional},
		} {
			if got := received.got(tc.signal, tc.name); got != tc.want {
				t.Errorf("optional metrics %v: %s received %q = %v, want %v",
					optional, tc.signal, tc.name, got, tc.want)
			}
		}
	}
}

func TestPyroscopeReceivesProfilesAndLogLevelIsHonoured(t *testing.T) {
	for _, tc := range []struct {
		level      string
		wantLogged bool
	}{
		{level: " OFF ", wantLogged: false},
		{level: "debug", wantLogged: false}, // goes to pyroscope's own logger instead
		{level: "info", wantLogged: true},
	} {
		t.Run(strings.TrimSpace(tc.level), func(t *testing.T) {
			restoreProviders(t)
			_, address := startCollector(t)
			names := make(chan string, 100)
			pyroscope := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				_, _ = io.Copy(io.Discard, r.Body)
				names <- r.URL.Query().Get("name")
			}))
			defer pyroscope.Close()

			var logs bytes.Buffer
			tel, err := Setup(context.Background(), config.Config{
				OtelEndpoint: address, OtelInsecure: true, TracesSampler: "always_on",
				PyroscopeEnabled: true, PyroscopeServerAddress: pyroscope.URL,
				PyroscopeApplicationName: "go-profile-test", PyroscopeLogLevel: tc.level,
				PyroscopeProfileTypes:   []string{"goroutines"},
				PyroscopeUploadInterval: 50 * time.Millisecond,
			}, slog.New(slog.NewTextHandler(&lockedWriter{w: &logs}, nil)))
			if err != nil {
				t.Fatalf("Setup: %v", err)
			}
			select {
			case name := <-names:
				if !strings.HasPrefix(name, "go-profile-test") {
					t.Errorf("profile uploaded for %q", name)
				}
			case <-time.After(20 * time.Second):
				t.Error("no profile was uploaded")
			}
			// The plain SDK provider would not link the profiles to spans.
			if _, plain := otelapi.GetTracerProvider().(*sdktrace.TracerProvider); plain {
				t.Error("the tracer provider does not link profiles to spans")
			}
			shutdown(t, tel)

			if got := strings.Contains(logs.String(), "component=pyroscope"); got != tc.wantLogged {
				t.Errorf("logged through slog = %v, want %v: %s", got, tc.wantLogged, logs.String())
			}
		})
	}
}

// lockedWriter lets the profiler goroutines share one buffer.
type lockedWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func (l *lockedWriter) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.w.Write(p)
}
