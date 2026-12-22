import type { ExecutionContext } from '@nestjs/common';
import { metrics, type Attributes, type Counter, type MeterProvider } from '@opentelemetry/api';
import type { DeprecatedCallEvent } from '../deprecation.interfaces';

export const DEPRECATED_REQUESTS_METRIC = 'http.server.deprecated_requests';

/**
 * The methods OpenTelemetry's HTTP semantic conventions define as known
 * (RFC 9110 plus PATCH); any other value is reported as "_OTHER". An @All()
 * route matches every method Node parses, so passing them through would add
 * a metric series per method. The raw value stays available to custom
 * listeners as DeprecatedCallEvent.method; it is not recorded here, because
 * http.request.method_original is a span attribute, not a metric dimension.
 */
const KNOWN_METHODS: ReadonlySet<string> = new Set([
  'CONNECT',
  'DELETE',
  'GET',
  'HEAD',
  'OPTIONS',
  'PATCH',
  'POST',
  'PUT',
  'TRACE',
]);

export interface OtelDeprecationListenerOptions {
  /** Explicit provider; defaults to the process-global meter registry. */
  meterProvider?: MeterProvider;
  /**
   * Extra attributes per request, e.g. the calling tenant or client. Every
   * distinct value adds a metric series, so return only bounded values and no
   * personal data. The built-in attributes win on a name clash.
   */
  attributes?: (event: DeprecatedCallEvent, context?: ExecutionContext) => Attributes;
}

/**
 * Ready-made onDeprecatedCall listener that counts requests to deprecated
 * endpoints. Only calls @opentelemetry/api — never creates providers.
 *
 * The global meter provider is resolved per event rather than once at
 * creation. Unlike traces, the metrics API has no proxy provider: until the
 * SDK registers one, metrics.getMeterProvider() returns the permanent no-op.
 * Listeners are typically created inside a @Module() decorator, which runs
 * during module import — before a bootstrap()-initiated sdk.start(). Binding
 * eagerly there would silently drop every measurement.
 */
export function createOtelDeprecationListener(
  options: OtelDeprecationListenerOptions = {},
): (event: DeprecatedCallEvent, context?: ExecutionContext) => void | Promise<void> {
  const explicitProvider = options.meterProvider;
  let boundProvider: MeterProvider | undefined;
  let counter: Counter | undefined;

  const resolveCounter = (): Counter => {
    const provider = explicitProvider ?? metrics.getMeterProvider();
    // Re-create only when the provider identity changes, so the steady-state
    // cost is one registry lookup and a reference comparison per request.
    if (counter === undefined || provider !== boundProvider) {
      // Commit the pair only once the counter exists: if the new provider
      // throws, the next event retries instead of writing to the old counter.
      const nextCounter = provider
        .getMeter('@camcima/nestjs-deprecation')
        .createCounter(DEPRECATED_REQUESTS_METRIC, {
          description: 'Number of requests served by deprecated endpoints',
          unit: '{request}',
        });
      boundProvider = provider;
      counter = nextCounter;
    }
    return counter;
  };

  return (event, context) => {
    const attributes: Attributes = {
      ...options.attributes?.(event, context),
      'http.request.method': KNOWN_METHODS.has(event.method) ? event.method : '_OTHER',
      'http.route': event.route,
      'deprecation.past_sunset': event.isPastSunset,
    };
    if (event.metadata.sunsetAtIso !== undefined) {
      attributes['deprecation.sunset_date'] = event.metadata.sunsetAtIso;
    }
    resolveCounter().add(1, attributes);
  };
}
