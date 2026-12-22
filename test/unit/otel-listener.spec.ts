import type { ExecutionContext } from '@nestjs/common';
import { metrics } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { DeprecatedCallEvent } from '../../src/deprecation.interfaces';
import {
  createOtelDeprecationListener,
  DEPRECATED_REQUESTS_METRIC,
} from '../../src/otel/create-otel-deprecation-listener';

function makeEvent(overrides: Partial<DeprecatedCallEvent> = {}): DeprecatedCallEvent {
  return {
    method: 'GET',
    route: '/orders/:id',
    controllerName: 'OrdersController',
    handlerName: 'byId',
    isPastSunset: false,
    metadata: {
      deprecationHeader: '@1782864000',
      deprecatedAtIso: '2026-07-01T00:00:00.000Z',
      sunsetAtIso: '2027-01-01T00:00:00.000Z',
      sunsetHeader: 'Fri, 01 Jan 2027 00:00:00 GMT',
      sunsetEpochMs: Date.parse('2027-01-01T00:00:00Z'),
    },
    ...overrides,
  };
}

describe('createOtelDeprecationListener', () => {
  it('increments the counter with low-cardinality attributes', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3600_000 });
    const meterProvider = new MeterProvider({ readers: [reader] });

    const listener = createOtelDeprecationListener({ meterProvider });
    void listener(makeEvent());
    void listener(makeEvent({ isPastSunset: true }));

    await reader.forceFlush();
    const [resourceMetrics] = exporter.getMetrics();
    const metric = resourceMetrics.scopeMetrics
      .flatMap((s) => s.metrics)
      .find((m) => m.descriptor.name === DEPRECATED_REQUESTS_METRIC);

    expect(metric).toBeDefined();
    expect(metric!.dataPoints).toHaveLength(2);
    const attributeSets = metric!.dataPoints.map((p) => p.attributes);
    expect(attributeSets).toContainEqual({
      'http.request.method': 'GET',
      'http.route': '/orders/:id',
      'deprecation.past_sunset': false,
      'deprecation.sunset_date': '2027-01-01T00:00:00.000Z',
    });
    expect(attributeSets).toContainEqual(
      expect.objectContaining({ 'deprecation.past_sunset': true }),
    );
    await meterProvider.shutdown();
  });

  it('adds custom attributes without letting them replace the built-in ones', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3600_000 });
    const meterProvider = new MeterProvider({ readers: [reader] });
    const context = { tenant: 'acme' } as unknown as ExecutionContext;

    const listener = createOtelDeprecationListener({
      meterProvider,
      attributes: (_event, ctx) => ({
        'app.tenant': (ctx as unknown as { tenant: string }).tenant,
        'http.route': 'overridden',
      }),
    });
    void listener(makeEvent(), context);

    await reader.forceFlush();
    const [metric] = exporter.getMetrics()[0].scopeMetrics.flatMap((s) => s.metrics);
    expect(metric.dataPoints[0].attributes).toMatchObject({
      'app.tenant': 'acme',
      'http.route': '/orders/:id',
    });
    await meterProvider.shutdown();
  });

  it('records through a global meter provider registered after creation', async () => {
    // The OTel metrics API has no proxy provider: before the SDK starts,
    // metrics.getMeterProvider() hands back the permanent no-op. A listener
    // built inside a @Module() decorator is created in exactly that window.
    metrics.disable();
    const listener = createOtelDeprecationListener();

    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3600_000 });
    const meterProvider = new MeterProvider({ readers: [reader] });
    metrics.setGlobalMeterProvider(meterProvider);

    try {
      void listener(makeEvent());
      await reader.forceFlush();
      const metric = (exporter.getMetrics()[0]?.scopeMetrics ?? [])
        .flatMap((s) => s.metrics)
        .find((m) => m.descriptor.name === DEPRECATED_REQUESTS_METRIC);
      expect(metric?.dataPoints ?? []).toHaveLength(1);
    } finally {
      metrics.disable();
      await meterProvider.shutdown();
    }
  });

  it('retries binding to a new global provider whose first createCounter() threw', () => {
    // Bound to the no-op first; when the real provider then fails once, the
    // listener must not keep writing to the no-op counter forever.
    metrics.disable();
    const listener = createOtelDeprecationListener();
    void listener(makeEvent());

    const add = vi.fn();
    let ready = false;
    const flakyProvider = {
      getMeter: () => {
        if (!ready) {
          ready = true;
          throw new Error('provider not ready');
        }
        return { createCounter: () => ({ add }) };
      },
    } as unknown as MeterProvider;
    metrics.setGlobalMeterProvider(flakyProvider);

    try {
      expect(() => listener(makeEvent())).toThrow('provider not ready');
      void listener(makeEvent());
      expect(add).toHaveBeenCalledTimes(1);
    } finally {
      metrics.disable();
    }
  });

  it('omits the sunset_date attribute when no sunset is set', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3600_000 });
    const meterProvider = new MeterProvider({ readers: [reader] });

    const listener = createOtelDeprecationListener({ meterProvider });
    void listener(
      makeEvent({
        metadata: { deprecationHeader: '@1782864000', deprecatedAtIso: '2026-07-01T00:00:00.000Z' },
      }),
    );

    await reader.forceFlush();
    const [resourceMetrics] = exporter.getMetrics();
    const metric = resourceMetrics.scopeMetrics
      .flatMap((s) => s.metrics)
      .find((m) => m.descriptor.name === DEPRECATED_REQUESTS_METRIC);
    expect(metric!.dataPoints[0].attributes).not.toHaveProperty('deprecation.sunset_date');
    await meterProvider.shutdown();
  });

  describe('http.request.method', () => {
    async function recordedMethods(methods: string[]): Promise<unknown[]> {
      const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
      const reader = new PeriodicExportingMetricReader({
        exporter,
        exportIntervalMillis: 3600_000,
      });
      const meterProvider = new MeterProvider({ readers: [reader] });
      const listener = createOtelDeprecationListener({ meterProvider });
      for (const method of methods) void listener(makeEvent({ method }));
      await reader.forceFlush();
      const metric = exporter
        .getMetrics()[0]
        .scopeMetrics.flatMap((s) => s.metrics)
        .find((m) => m.descriptor.name === DEPRECATED_REQUESTS_METRIC)!;
      await meterProvider.shutdown();
      return metric.dataPoints.map((p) => p.attributes['http.request.method']);
    }

    it('keeps the methods OpenTelemetry defines as known', async () => {
      const known = [
        'CONNECT',
        'DELETE',
        'GET',
        'HEAD',
        'OPTIONS',
        'PATCH',
        'POST',
        'PUT',
        'TRACE',
      ];
      // Plain strings: the default code-unit order is what both sides need.
      // oxlint-disable-next-line typescript/require-array-sort-compare
      expect((await recordedMethods(known)).sort()).toEqual([...known].sort());
    });

    it('reports any other method as _OTHER, bounding the metric cardinality', async () => {
      // An @All() route accepts every method Node parses (PROPFIND, MKCOL, ...).
      const methods = await recordedMethods(['PROPFIND', 'MKCOL', 'get', 'UNKNOWN']);
      expect(methods).toEqual(['_OTHER']);
    });
  });
});
