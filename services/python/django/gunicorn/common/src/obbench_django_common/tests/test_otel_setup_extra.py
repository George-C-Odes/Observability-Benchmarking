from __future__ import annotations

import logging
import os
import sys
import types
from typing import Any
from unittest import TestCase, mock

from obbench_django_common.infrastructure import otel_setup


class OTelSetupExtraTests(TestCase):
    def test_sdk_disabled_and_optional_step_helpers_cover_success_and_nonfatal_failures(
        self,
    ) -> None:
        with mock.patch.dict(os.environ, {"OTEL_SDK_DISABLED": "yes"}, clear=False):
            self.assertTrue(otel_setup.is_otel_sdk_disabled())

        action = mock.Mock(side_effect=RuntimeError("boom"))

        with self.assertLogs("hello", level="DEBUG") as logs:
            result = otel_setup.run_optional_otel_step(action, "optional step failed")

        self.assertFalse(result)
        self.assertTrue(any("optional step failed" in message for message in logs.output))
        self.assertTrue(otel_setup.run_optional_otel_step(mock.Mock(), "unused"))

    @staticmethod
    def test_apply_instrumentor_helpers_import_and_invoke_expected_methods() -> None:
        django_instrumentor = mock.Mock()
        logging_instrumentor = mock.Mock()
        modules = {
            "opentelemetry.instrumentation.django": types.SimpleNamespace(
                DjangoInstrumentor=mock.Mock(return_value=django_instrumentor)
            ),
            "opentelemetry.instrumentation.logging": types.SimpleNamespace(
                LoggingInstrumentor=mock.Mock(return_value=logging_instrumentor)
            ),
        }

        with mock.patch.dict(sys.modules, modules, clear=False):
            otel_setup.apply_django_instrumentor()
            otel_setup.apply_logging_instrumentor()

        django_instrumentor.instrument.assert_called_once_with(
            excluded_urls=otel_setup.EXCLUDED_URLS
        )
        logging_instrumentor.instrument.assert_called_once_with(set_logging_format=True)

    def test_instrument_app_and_configure_sdk_skip_when_disabled(self) -> None:
        otel_setup.reset_otel_setup_state()
        self.addCleanup(otel_setup.reset_otel_setup_state)
        with (
            mock.patch.dict(os.environ, {"OTEL_SDK_DISABLED": "true"}, clear=False),
            mock.patch.object(otel_setup, "apply_django_instrumentor") as django_inst,
            mock.patch.object(otel_setup, "apply_logging_instrumentor") as logging_inst,
            self.assertLogs("hello", level="INFO") as logs,
        ):
            otel_setup.instrument_app()
            otel_setup.configure_sdk()

        django_inst.assert_not_called()
        logging_inst.assert_not_called()
        self.assertTrue(
            any("OTel app instrumentation skipped" in message for message in logs.output)
        )
        self.assertTrue(any("OTel SDK setup skipped" in message for message in logs.output))

    def test_configure_sdk_installs_context_filter_and_is_idempotent(self) -> None:
        otel_setup.reset_otel_setup_state()
        self.addCleanup(otel_setup.reset_otel_setup_state)
        context_logger = mock.Mock()
        real_get_logger = logging.getLogger

        def fake_get_logger(name: str) -> Any:
            if name == "opentelemetry.context":
                return context_logger
            return real_get_logger(name)

        with (
            mock.patch.dict(
                os.environ,
                {
                    "OTEL_SDK_DISABLED": "false",
                    "OTEL_SUPPRESS_CONTEXT_DETACH_ERRORS": "true",
                },
                clear=False,
            ),
            mock.patch.object(otel_setup, "configure_sdk_providers") as do_configure_sdk,
            mock.patch.object(logging, "getLogger", side_effect=fake_get_logger),
            self.assertLogs("hello", level="DEBUG") as logs,
        ):
            otel_setup.configure_sdk()
            otel_setup.configure_sdk()

        do_configure_sdk.assert_called_once_with()
        context_logger.addFilter.assert_called_once()
        self.assertTrue(
            any("Installed context detach log filter" in message for message in logs.output)
        )
        self.assertTrue(any("OTel SDK configured" in message for message in logs.output))

    def test_wrap_asgi_application_returns_original_application(self) -> None:
        application = object()
        self.assertIs(application, otel_setup.wrap_asgi_application(application))

    @staticmethod
    def test_do_configure_sdk_wires_tracing_metrics_and_log_export() -> None:
        trace_api = types.SimpleNamespace(set_tracer_provider=mock.Mock())
        metrics_api = types.SimpleNamespace(set_meter_provider=mock.Mock())
        resource = object()
        resource_cls = types.SimpleNamespace(create=mock.Mock(return_value=resource))
        tracer_provider = mock.Mock()
        meter_provider = mock.Mock()
        batch_span_processor = object()
        metric_reader = object()

        modules = {
            "opentelemetry": types.ModuleType("opentelemetry"),
            "opentelemetry.trace": trace_api,
            "opentelemetry.metrics": metrics_api,
            "opentelemetry.exporter.otlp.proto.grpc.metric_exporter": types.SimpleNamespace(
                OTLPMetricExporter=mock.Mock(return_value="metric-exporter")
            ),
            "opentelemetry.exporter.otlp.proto.grpc.trace_exporter": types.SimpleNamespace(
                OTLPSpanExporter=mock.Mock(return_value="span-exporter")
            ),
            "opentelemetry.sdk.metrics": types.SimpleNamespace(
                MeterProvider=mock.Mock(return_value=meter_provider)
            ),
            "opentelemetry.sdk.metrics.export": types.SimpleNamespace(
                PeriodicExportingMetricReader=mock.Mock(return_value=metric_reader)
            ),
            "opentelemetry.sdk.metrics.view": types.SimpleNamespace(
                DropAggregation=mock.Mock(), View=mock.Mock()
            ),
            "opentelemetry.sdk.resources": types.SimpleNamespace(Resource=resource_cls),
            "opentelemetry.sdk.trace": types.SimpleNamespace(
                TracerProvider=mock.Mock(return_value=tracer_provider)
            ),
            "opentelemetry.sdk.trace.export": types.SimpleNamespace(
                BatchSpanProcessor=mock.Mock(return_value=batch_span_processor)
            ),
        }

        modules["opentelemetry"].trace = trace_api
        modules["opentelemetry"].metrics = metrics_api

        with (
            mock.patch.dict(sys.modules, modules, clear=False),
            mock.patch.object(otel_setup, "configure_log_export") as configure_log_export,
            mock.patch.object(otel_setup.os, "getpid", return_value=2468),
        ):
            otel_setup.configure_sdk_providers()

        resource_cls.create.assert_called_once_with({"process.pid": 2468})
        tracer_provider.add_span_processor.assert_called_once_with(batch_span_processor)
        trace_api.set_tracer_provider.assert_called_once_with(tracer_provider)
        metrics_api.set_meter_provider.assert_called_once_with(meter_provider)
        configure_log_export.assert_called_once_with(resource)

    @staticmethod
    def test_configure_log_export_attaches_handlers_and_sets_global_provider() -> None:
        logger_provider = mock.Mock()
        batch_log_record_processor = object()
        otel_handler = object()
        hello_logger = mock.Mock()
        django_logger = mock.Mock()
        resource = mock.Mock()

        modules = {
            "opentelemetry.exporter.otlp.proto.grpc.log_exporter": types.SimpleNamespace(
                OTLPLogExporter=mock.Mock(return_value="log-exporter")
            ),
            "opentelemetry.sdk.logs": types.SimpleNamespace(
                LoggerProvider=mock.Mock(return_value=logger_provider),
            ),
            "opentelemetry.instrumentation.logging.handler": types.SimpleNamespace(
                LoggingHandler=mock.Mock(return_value=otel_handler),
            ),
            "opentelemetry.sdk.logs.export": types.SimpleNamespace(
                BatchLogRecordProcessor=mock.Mock(return_value=batch_log_record_processor)
            ),
            "opentelemetry.logs": types.SimpleNamespace(set_logger_provider=mock.Mock()),
        }

        def fake_get_logger(name: str) -> Any:
            if name == "hello":
                return hello_logger
            if name == "django":
                return django_logger
            raise AssertionError(f"unexpected logger name: {name}")

        with (
            mock.patch.dict(sys.modules, modules, clear=False),
            mock.patch.object(logging, "getLogger", side_effect=fake_get_logger),
        ):
            otel_setup.configure_log_export(resource)

        logger_provider.add_log_record_processor.assert_called_once_with(batch_log_record_processor)
        modules["opentelemetry.logs"].set_logger_provider.assert_called_once_with(logger_provider)
        hello_logger.addHandler.assert_called_once_with(otel_handler)
        django_logger.addHandler.assert_called_once_with(otel_handler)

    def test_active_requests_are_not_exported(self) -> None:
        from opentelemetry.sdk.metrics.export import InMemoryMetricReader

        reader = InMemoryMetricReader()
        with (
            # The image build runs the tests with the SDK switched off.
            mock.patch.dict(os.environ, {"OTEL_SDK_DISABLED": "false"}),
            mock.patch(
                "opentelemetry.sdk.metrics.export.PeriodicExportingMetricReader",
                return_value=reader,
            ),
            mock.patch("opentelemetry.metrics.set_meter_provider") as set_meter_provider,
            mock.patch("opentelemetry.trace.set_tracer_provider") as set_tracer_provider,
            mock.patch.object(otel_setup, "configure_log_export"),
        ):
            otel_setup.configure_sdk_providers()
        self.addCleanup(set_tracer_provider.call_args.args[0].shutdown)
        provider = set_meter_provider.call_args.args[0]
        self.addCleanup(provider.shutdown)

        meter = provider.get_meter("test")
        meter.create_up_down_counter("http.server.active_requests").add(1)
        meter.create_histogram("http.server.request.duration").record(1)

        data = reader.get_metrics_data()
        exported = [
            metric.name
            for resource_metrics in (data.resource_metrics if data else [])
            for scope_metrics in resource_metrics.scope_metrics
            for metric in scope_metrics.metrics
        ]
        self.assertEqual(["http.server.request.duration"], exported)

    def test_configure_log_export_works_with_the_installed_otel_packages(self) -> None:
        # No fake modules: an OTel upgrade that moves or removes an API must fail here.
        from opentelemetry.sdk.logs.export import InMemoryLogRecordExporter
        from opentelemetry.sdk.resources import Resource

        exporter = InMemoryLogRecordExporter()
        app_loggers = [logging.getLogger(name) for name in ("hello", "django")]
        for app_logger in app_loggers:
            self.addCleanup(setattr, app_logger, "handlers", list(app_logger.handlers))
            self.addCleanup(app_logger.setLevel, app_logger.level)
            app_logger.setLevel(logging.INFO)

        with (
            mock.patch.dict(os.environ, {"OTEL_SDK_DISABLED": "false"}, clear=False),
            mock.patch(
                "opentelemetry.exporter.otlp.proto.grpc.log_exporter.OTLPLogExporter",
                return_value=exporter,
            ),
            mock.patch("opentelemetry.logs.set_logger_provider") as set_logger_provider,
        ):
            otel_setup.configure_log_export(Resource.create({"service.name": "test"}))
            provider = set_logger_provider.call_args.args[0]
            self.addCleanup(provider.shutdown)
            for app_logger in app_loggers:
                app_logger.info("exported by %s", app_logger.name)
            provider.force_flush()

        self.assertEqual(
            ["exported by hello", "exported by django"],
            [item.log_record.body for item in exporter.get_finished_logs()],
        )

    def test_configure_sdk_providers_warns_when_log_export_fails(self) -> None:
        fake = mock.MagicMock()
        names = (
            "opentelemetry",
            "opentelemetry.exporter.otlp.proto.grpc.metric_exporter",
            "opentelemetry.exporter.otlp.proto.grpc.trace_exporter",
            "opentelemetry.sdk.metrics",
            "opentelemetry.sdk.metrics.export",
            "opentelemetry.sdk.metrics.view",
            "opentelemetry.sdk.resources",
            "opentelemetry.sdk.trace",
            "opentelemetry.sdk.trace.export",
        )
        with (
            mock.patch.dict(sys.modules, dict.fromkeys(names, fake), clear=False),
            mock.patch.object(otel_setup, "configure_log_export", side_effect=AttributeError),
            self.assertLogs("hello", level="WARNING") as logs,
        ):
            otel_setup.configure_sdk_providers()

        self.assertTrue(any("OTel log export setup failed" in line for line in logs.output))

    @staticmethod
    def test_shutdown_helpers_call_provider_shutdown_when_available() -> None:
        tracer_provider = mock.Mock()
        meter_provider = mock.Mock()
        logger_provider = mock.Mock()
        modules = {
            "opentelemetry": types.ModuleType("opentelemetry"),
            "opentelemetry.trace": types.SimpleNamespace(
                get_tracer_provider=mock.Mock(return_value=tracer_provider)
            ),
            "opentelemetry.metrics": types.SimpleNamespace(
                get_meter_provider=mock.Mock(return_value=meter_provider)
            ),
            "opentelemetry.logs": types.SimpleNamespace(
                get_logger_provider=mock.Mock(return_value=logger_provider)
            ),
        }
        modules["opentelemetry"].trace = modules["opentelemetry.trace"]
        modules["opentelemetry"].metrics = modules["opentelemetry.metrics"]

        with mock.patch.dict(sys.modules, modules, clear=False):
            otel_setup.shutdown_traces_and_metrics()
            otel_setup.shutdown_logs()

        tracer_provider.shutdown.assert_called_once_with()
        meter_provider.shutdown.assert_called_once_with()
        logger_provider.shutdown.assert_called_once_with()

    def test_shutdown_accepts_providers_without_shutdown_and_still_closes_other_providers(
        self,
    ) -> None:
        # Proxy/no-op providers may have no shutdown API when SDK setup was skipped.
        for missing in ("traces", "metrics", "logs", "all"):
            with TestCase.subTest(self, missing=missing):
                shutdown_providers = {
                    name: mock.Mock()
                    for name in ("traces", "metrics", "logs")
                    if missing not in (name, "all")
                }
                providers = {
                    name: shutdown_providers.get(name, object())
                    for name in ("traces", "metrics", "logs")
                }
                with (
                    mock.patch(
                        "opentelemetry.trace.get_tracer_provider", return_value=providers["traces"]
                    ),
                    mock.patch(
                        "opentelemetry.metrics.get_meter_provider",
                        return_value=providers["metrics"],
                    ),
                    mock.patch(
                        "obbench_django_common.infrastructure.otel_setup.import_module",
                        return_value=types.SimpleNamespace(
                            get_logger_provider=mock.Mock(return_value=providers["logs"])
                        ),
                    ),
                ):
                    otel_setup.shutdown_sdk()

                for provider in shutdown_providers.values():
                    provider.shutdown.assert_called_once_with()
