import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  NestInterceptor,
  Optional,
  Type,
} from '@nestjs/common';
import { SSE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { assertKnownOptions } from './assert-known-options';
import { DEPRECATION_METADATA_KEY, DEPRECATION_MODULE_OPTIONS } from './deprecation.constants';
import { DeprecationMetadata, DeprecationModuleOptions } from './deprecation.interfaces';
import { ownClassMetadata } from './deprecation.metadata';

/**
 * Per-request "already signalled" marker. Registered globally by key so that
 * two copies of this package in one dependency tree still dedupe each other.
 */
const SIGNALLED = Symbol.for('camcima:nestjs-deprecation:signalled');

/** Failure logging: at most this many distinct messages per category per window. */
const MAX_WARNINGS_PER_WINDOW = 5;
const WARNING_WINDOW_MS = 60_000;

@Injectable()
export class DeprecationInterceptor implements NestInterceptor {
  private readonly logger = new Logger(DeprecationInterceptor.name);
  private readonly options: DeprecationModuleOptions;
  private readonly metadataCache = new WeakMap<
    object,
    WeakMap<object, DeprecationMetadata | null>
  >();
  /** Warnings emitted per category in the current window, to suppress repeats. */
  private readonly recentWarnings = new Map<string, { since: number; messages: Set<string> }>();

  constructor(
    private readonly reflector: Reflector,
    @Optional()
    @Inject(DEPRECATION_MODULE_OPTIONS)
    options?: DeprecationModuleOptions,
  ) {
    this.options = validateModuleOptions(options);
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    // The handler is called exactly once, outside the try: nothing this
    // interceptor does may skip it, and a throw of its own must not be
    // swallowed and retried.
    try {
      if (this.options.enabled !== false && context.getType() === 'http') {
        this.signal(context);
      }
    } catch (error) {
      this.warnOnce('intercept', `Deprecation interceptor skipped: ${safeString(error)}`);
    }
    return next.handle();
  }

  private signal(context: ExecutionContext): void {
    const metadata = this.resolveMetadata(context.getHandler(), context.getClass());
    if (!metadata) return;
    const http = context.switchToHttp();
    const request = http.getRequest<RouteCarrier>();
    // Tolerate duplicate module registration (forRoot() imported twice
    // creates two interceptor instances): the first writer wins; later
    // instances skip so Link relations and telemetry are not duplicated.
    if (this.claimRequest(request)) return;
    // Write BEFORE next.handle() so headers survive thrown exceptions and
    // are flushed with the first byte of streaming responses.
    const isSse = Reflect.getMetadata(SSE_METADATA, context.getHandler()) === true;
    this.writeHeaders(http.getResponse(), metadata, isSse);
    this.notify(context, request, metadata);
  }

  /**
   * These failures are per-request, so a permanently broken listener or a
   * response that is always already sent would otherwise log at full request
   * rate. Within a window each distinct message is logged once, up to a cap,
   * since a message may embed per-request data. A fault that persists or
   * comes back is logged again in a later window.
   *
   * Never throws: Nest's Logger forwards to the app's own LoggerService
   * without a try/catch, and this runs on the request path and inside a
   * detached promise handler, where a throw would fail the request or
   * surface as an unhandled rejection.
   */
  private warnOnce(category: string, message: string): void {
    const now = Date.now();
    let recent = this.recentWarnings.get(category);
    if (recent === undefined || now - recent.since >= WARNING_WINDOW_MS) {
      recent = { since: now, messages: new Set() };
      this.recentWarnings.set(category, recent);
    }
    if (recent.messages.has(message) || recent.messages.size >= MAX_WARNINGS_PER_WINDOW) return;
    recent.messages.add(message);
    try {
      this.logger.warn(message);
    } catch {
      // Nowhere left to report to.
    }
  }

  /**
   * Decorator metadata is built once at boot and frozen, so it is resolved
   * once per (handler, controller) pair rather than on every request — this
   * interceptor is global and runs on undeprecated routes too. Keyed by
   * controller as well as handler because an inherited handler resolves
   * against each subclass's own class-level metadata. Both keys are held
   * weakly, so nothing outlives the classes it came from.
   */
  private resolveMetadata(
    // oxlint-disable-next-line typescript/no-unsafe-function-type -- what ExecutionContext.getHandler() returns
    handler: Function,
    controller: Type<unknown>,
  ): DeprecationMetadata | undefined {
    let byController = this.metadataCache.get(handler);
    if (byController === undefined) {
      byController = new WeakMap();
      this.metadataCache.set(handler, byController);
    }
    const cached = byController.get(controller);
    if (cached !== undefined) return cached ?? undefined;

    const resolved =
      this.reflector.get<DeprecationMetadata | undefined>(DEPRECATION_METADATA_KEY, handler) ??
      ownClassMetadata(controller) ??
      null;
    byController.set(controller, resolved);
    return resolved ?? undefined;
  }

  /**
   * Claims this request for the first interceptor instance that reaches it,
   * returning true when another instance already did.
   *
   * The marker lives on the request, not on the response headers: sibling
   * instances share the request object, while a `Deprecation` header written
   * by unrelated middleware (e.g. an app migrating off a hand-rolled solution)
   * must not suppress this library's own Sunset/Link writes and telemetry.
   */
  private claimRequest(request: unknown): boolean {
    if (typeof request !== 'object' || request === null) return false;
    const marked = request as Record<PropertyKey, unknown>;
    if (marked[SIGNALLED] === true) return true;
    try {
      marked[SIGNALLED] = true;
    } catch {
      // A frozen request cannot carry the marker. Signalling twice under
      // duplicate registration beats not signalling at all.
    }
    return false;
  }

  private writeHeaders(
    // Both Express (Response) and Fastify (Reply) expose header() and getHeader().
    response: {
      header: (name: string, value: string) => unknown;
      getHeader?: (name: string) => unknown;
      /** Fastify only: the underlying Node response. */
      raw?: { setHeader: (name: string, value: string) => unknown };
    },
    metadata: DeprecationMetadata,
    isSse: boolean,
  ): void {
    try {
      // For @Sse() routes Nest copies the reply's headers before interceptors
      // run and streams to the raw response, so on Fastify a header set on the
      // reply alone is never sent.
      const raw = isSse ? response.raw : undefined;
      const write = (name: string, value: string): void => {
        response.header(name, value);
        raw?.setHeader(name, value);
      };
      write('Deprecation', metadata.deprecationHeader);
      if (metadata.sunsetHeader !== undefined) {
        write('Sunset', metadata.sunsetHeader);
      }
      if (metadata.linkHeader !== undefined) {
        const existing = response.getHeader?.('Link');
        // The adapter returns whatever it stored (a string, or an array of them), and
        // String() is the intended way to join it.
        // oxlint-disable-next-line typescript/no-base-to-string
        const previous = existing ? `${String(existing)}, ${metadata.linkHeader}` : undefined;
        write('Link', previous ?? metadata.linkHeader);
      }
    } catch (error) {
      this.warnOnce('headers', `Failed to write deprecation headers: ${safeString(error)}`);
    }
  }

  private notify(
    context: ExecutionContext,
    request: RouteCarrier,
    metadata: DeprecationMetadata,
  ): void {
    const listener = this.options.onDeprecatedCall;
    if (!listener) return;
    try {
      const result: unknown = listener(
        {
          // `method` is typed unknown because adapters differ; String() is the intended coercion.
          // oxlint-disable-next-line typescript/no-base-to-string
          method: String(request.method ?? 'UNKNOWN'),
          route: resolveRoutePattern(request),
          controllerName: context.getClass().name,
          handlerName: context.getHandler().name,
          metadata,
          isPastSunset: metadata.sunsetEpochMs !== undefined && Date.now() > metadata.sunsetEpochMs,
        },
        context,
      );
      if (isThenable(result)) {
        result.then(undefined, (error) => {
          this.warnOnce(
            'listener-rejected',
            `onDeprecatedCall listener rejected: ${safeString(error)}`,
          );
        });
      }
    } catch (error) {
      this.warnOnce('listener-threw', `onDeprecatedCall listener threw: ${safeString(error)}`);
    }
  }
}

const KNOWN_OPTIONS: Record<keyof DeprecationModuleOptions, true> = {
  enabled: true,
  onDeprecatedCall: true,
};

/**
 * Fail closed at boot: a misconfigured module (e.g. a misspelled
 * "onDeprecatedCall" in untyped config, or a forRootAsync factory returning
 * null) must be an error at startup, not a silent per-request disablement of
 * deprecation signalling.
 */
export function validateModuleOptions(options: unknown): DeprecationModuleOptions {
  if (options === undefined) return {};
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    const got = options === null ? 'null' : Array.isArray(options) ? 'array' : typeof options;
    throw new Error(
      `[nestjs-deprecation] DeprecationModule options must be an object, got: ${got}. Check your forRoot()/forRootAsync() configuration.`,
    );
  }
  assertKnownOptions<DeprecationModuleOptions>(options, KNOWN_OPTIONS, 'DeprecationModule:');
  const { enabled, onDeprecatedCall } = options as DeprecationModuleOptions;
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    throw new Error(`[nestjs-deprecation] DeprecationModule "enabled" must be a boolean.`);
  }
  if (onDeprecatedCall !== undefined && typeof onDeprecatedCall !== 'function') {
    throw new Error(
      `[nestjs-deprecation] DeprecationModule "onDeprecatedCall" must be a function.`,
    );
  }
  return options;
}

/** The route-pattern fields this library reads, across adapters. */
interface RouteCarrier {
  method?: unknown;
  routeOptions?: { url?: string };
  routerPath?: string;
  route?: { path?: string };
}

/**
 * Route PATTERN across adapters: Fastify v4+ / Fastify v3 / Express.
 * Deliberately never falls back to request.url: a concrete URL carries path
 * ids and query strings, breaking the documented low-cardinality guarantee.
 */
function resolveRoutePattern(request: RouteCarrier): string {
  return request.routeOptions?.url ?? request.routerPath ?? request.route?.path ?? 'unknown';
}

/** String(value), except that it never throws (e.g. for a null-prototype object). */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return '[value not convertible to a string]';
  }
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function';
}
