import 'reflect-metadata';
import type { MockInstance } from 'vitest';
import { CallHandler, ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, of, throwError } from 'rxjs';
import { DeprecatedCallEvent, DeprecationModuleOptions } from '../../src/deprecation.interfaces';
import { DeprecationInterceptor } from '../../src/deprecation.interceptor';
import { Deprecated } from '../../src/deprecated.decorator';

class OrdersController {
  @Deprecated({
    deprecatedAt: '2026-07-01T00:00:00Z',
    sunsetAt: '2027-01-01T00:00:00Z',
    successor: '/v2/orders',
  })
  list() {
    return [];
  }

  fresh() {
    return [];
  }

  @Deprecated({ deprecatedAt: '2020-01-01T00:00:00Z', sunsetAt: '2020-06-01T00:00:00Z' })
  legacy() {
    return [];
  }
}

interface Harness {
  interceptor: DeprecationInterceptor;
  context: ExecutionContext;
  headers: Record<string, string>;
}

function createHarness(
  handler: (...args: never[]) => unknown,
  options: DeprecationModuleOptions = {},
  existingHeaders: Record<string, string> = {},
  contextType = 'http',
  request: Record<string, unknown> = { method: 'GET', route: { path: '/orders' } },
): Harness {
  const headers: Record<string, string> = { ...existingHeaders };
  const response = {
    header: (name: string, value: string) => {
      headers[name] = value;
    },
    getHeader: (name: string) => headers[name],
  };
  const context = {
    getType: () => contextType,
    getHandler: () => handler,
    getClass: () => OrdersController,
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { interceptor: new DeprecationInterceptor(new Reflector(), options), context, headers };
}

const next: CallHandler = { handle: () => of('ok') };

describe('DeprecationInterceptor', () => {
  it('writes Deprecation, Sunset and Link headers for a deprecated handler', async () => {
    const { interceptor, context, headers } = createHarness(OrdersController.prototype.list);
    await firstValueFrom(interceptor.intercept(context, next));
    expect(headers).toEqual({
      Deprecation: '@1782864000',
      Sunset: 'Fri, 01 Jan 2027 00:00:00 GMT',
      Link: '</v2/orders>; rel="successor-version"',
    });
  });

  it('writes nothing for an undecorated handler', async () => {
    const { interceptor, context, headers } = createHarness(OrdersController.prototype.fresh);
    await firstValueFrom(interceptor.intercept(context, next));
    expect(headers).toEqual({});
  });

  it('writes headers even when the handler errors (headers set before handle())', async () => {
    const { interceptor, context, headers } = createHarness(OrdersController.prototype.list);
    const failing: CallHandler = { handle: () => throwError(() => new Error('boom')) };
    await expect(firstValueFrom(interceptor.intercept(context, failing))).rejects.toThrow('boom');
    expect(headers.Deprecation).toBe('@1782864000');
  });

  it('appends to an existing Link header instead of overwriting', async () => {
    const { interceptor, context, headers } = createHarness(
      OrdersController.prototype.list,
      {},
      { Link: '</orders?page=2>; rel="next"' },
    );
    await firstValueFrom(interceptor.intercept(context, next));
    expect(headers.Link).toBe(
      '</orders?page=2>; rel="next", </v2/orders>; rel="successor-version"',
    );
  });

  it('does nothing when enabled is false', async () => {
    const { interceptor, context, headers } = createHarness(OrdersController.prototype.list, {
      enabled: false,
    });
    await firstValueFrom(interceptor.intercept(context, next));
    expect(headers).toEqual({});
  });

  it('ignores non-http contexts', async () => {
    const { interceptor, context, headers } = createHarness(
      OrdersController.prototype.list,
      {},
      {},
      'rpc',
    );
    await firstValueFrom(interceptor.intercept(context, next));
    expect(headers).toEqual({});
  });

  it('invokes onDeprecatedCall with the event', async () => {
    const events: DeprecatedCallEvent[] = [];
    const { interceptor, context } = createHarness(OrdersController.prototype.list, {
      onDeprecatedCall: (event) => {
        events.push(event);
      },
    });
    await firstValueFrom(interceptor.intercept(context, next));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      method: 'GET',
      route: '/orders',
      controllerName: 'OrdersController',
      handlerName: 'list',
      isPastSunset: false,
    });
    expect(events[0].metadata.deprecationHeader).toBe('@1782864000');
  });

  it('reports isPastSunset=true when the sunset date has passed', async () => {
    const events: DeprecatedCallEvent[] = [];
    const { interceptor, context } = createHarness(OrdersController.prototype.legacy, {
      onDeprecatedCall: (event) => {
        events.push(event);
      },
    });
    await firstValueFrom(interceptor.intercept(context, next));
    expect(events[0].isPastSunset).toBe(true);
  });

  it('swallows listener errors and still completes the request', async () => {
    const { interceptor, context, headers } = createHarness(OrdersController.prototype.list, {
      onDeprecatedCall: () => {
        throw new Error('listener boom');
      },
    });
    await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
    expect(headers.Deprecation).toBe('@1782864000');
  });

  it('swallows header-write errors and still completes the request', async () => {
    const { interceptor, context } = createHarness(OrdersController.prototype.list);
    const broken = context.switchToHttp().getResponse<{ header: unknown }>();
    broken.header = () => {
      throw new Error('headers already sent');
    };
    await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
  });

  it('contains rejected async listeners without an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const capture = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', capture);
    try {
      const { interceptor, context, headers } = createHarness(OrdersController.prototype.list, {
        onDeprecatedCall: async () => {
          throw new Error('async listener boom');
        },
      });
      await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
      expect(headers.Deprecation).toBe('@1782864000');
    } finally {
      process.off('unhandledRejection', capture);
    }
  });

  it('signals normally when unrelated middleware already set a Deprecation header', async () => {
    const events: DeprecatedCallEvent[] = [];
    const { interceptor, context, headers } = createHarness(
      OrdersController.prototype.list,
      {
        onDeprecatedCall: (event) => {
          events.push(event);
        },
      },
      { Deprecation: '@1000000000' },
    );
    await firstValueFrom(interceptor.intercept(context, next));
    expect(headers.Deprecation).toBe('@1782864000');
    expect(headers.Sunset).toBe('Fri, 01 Jan 2027 00:00:00 GMT');
    expect(headers.Link).toBe('</v2/orders>; rel="successor-version"');
    expect(events).toHaveLength(1);
  });

  it('skips when a sibling interceptor instance already signalled this request', async () => {
    const events: DeprecatedCallEvent[] = [];
    const options: DeprecationModuleOptions = {
      onDeprecatedCall: (event) => {
        events.push(event);
      },
    };
    const { interceptor, context, headers } = createHarness(
      OrdersController.prototype.list,
      options,
    );
    const second = new DeprecationInterceptor(new Reflector(), options);
    await firstValueFrom(interceptor.intercept(context, next));
    await firstValueFrom(second.intercept(context, next));
    expect(headers.Link).toBe('</v2/orders>; rel="successor-version"');
    expect(events).toHaveLength(1);
  });

  it.each([[null], ['nope'], [42], [[]]])(
    'rejects non-object module options at boot: %j',
    (options) => {
      expect(() => new DeprecationInterceptor(new Reflector(), options as never)).toThrow(
        /options must be an object/,
      );
    },
  );

  it('rejects a non-function onDeprecatedCall at boot', () => {
    expect(
      () => new DeprecationInterceptor(new Reflector(), { onDeprecatedCall: 'log' } as never),
    ).toThrow(/"onDeprecatedCall" must be a function/);
  });

  it('rejects a non-boolean enabled at boot', () => {
    expect(() => new DeprecationInterceptor(new Reflector(), { enabled: 'yes' } as never)).toThrow(
      /"enabled" must be a boolean/,
    );
  });

  it('reads decorator metadata once per handler instead of on every request', async () => {
    const lookup = vi.spyOn(Reflector.prototype, 'get');
    try {
      const { interceptor, context } = createHarness(OrdersController.prototype.fresh);
      await firstValueFrom(interceptor.intercept(context, next));
      await firstValueFrom(interceptor.intercept(context, next));
      await firstValueFrom(interceptor.intercept(context, next));
      expect(lookup).toHaveBeenCalledTimes(1);
    } finally {
      lookup.mockRestore();
    }
  });

  describe('class-level deprecation and inheritance', () => {
    /** Runs one request through `interceptor`, returning headers and events. */
    async function signalFor(handler: object, controller: unknown) {
      const headers: Record<string, string> = {};
      const events: DeprecatedCallEvent[] = [];
      const interceptor = new DeprecationInterceptor(new Reflector(), {
        onDeprecatedCall: (event) => {
          events.push(event);
        },
      });
      const context = {
        getType: () => 'http',
        getHandler: () => handler,
        getClass: () => controller,
        switchToHttp: () => ({
          getResponse: () => ({
            header: (name: string, value: string) => {
              headers[name] = value;
            },
          }),
          getRequest: () => ({ method: 'GET', route: { path: '/x' } }),
        }),
      } as unknown as ExecutionContext;
      await firstValueFrom(interceptor.intercept(context, next));
      return { headers, events };
    }

    @Deprecated({ deprecatedAt: '2026-07-01T00:00:00Z', sunsetAt: '2027-01-01T00:00:00Z' })
    class OrdersV1Controller {
      list() {
        return [];
      }
    }
    // The usual versioning pattern: the successor extends the deprecated one.
    class OrdersV2Controller extends OrdersV1Controller {
      override list() {
        return [];
      }
    }
    class ItemsV2Controller extends OrdersV1Controller {}

    it('does not extend a class-level deprecation to a subclass that overrides the handler', async () => {
      expect(
        (await signalFor(OrdersV1Controller.prototype.list, OrdersV1Controller)).headers,
      ).toMatchObject({ Sunset: 'Fri, 01 Jan 2027 00:00:00 GMT' });
      const { headers, events } = await signalFor(
        OrdersV2Controller.prototype.list,
        OrdersV2Controller,
      );
      expect(headers).toEqual({});
      expect(events).toEqual([]);
    });

    it('does not extend a class-level deprecation to a subclass that inherits the handler', async () => {
      const { headers, events } = await signalFor(
        ItemsV2Controller.prototype.list,
        ItemsV2Controller,
      );
      expect(headers).toEqual({});
      expect(events).toEqual([]);
    });

    it('applies a class-level deprecation declared on the subclass to inherited handlers', async () => {
      class BaseController {
        list() {
          return [];
        }
      }
      @Deprecated({ deprecatedAt: '2026-07-01T00:00:00Z' })
      class LegacyController extends BaseController {}
      const { headers } = await signalFor(BaseController.prototype.list, LegacyController);
      expect(headers.Deprecation).toBe('@1782864000');
      expect((await signalFor(BaseController.prototype.list, BaseController)).headers).toEqual({});
    });
  });

  it('caches metadata per controller, so an inherited handler keeps its own', async () => {
    class BaseController {
      @Deprecated({ deprecatedAt: '2026-07-01T00:00:00Z' })
      shared() {
        return [];
      }
    }
    class ChildController extends BaseController {}
    const handler = BaseController.prototype.shared;
    const interceptor = new DeprecationInterceptor(new Reflector(), {});
    const headersFor = async (controller: unknown) => {
      const headers: Record<string, string> = {};
      const response = {
        header: (name: string, value: string) => {
          headers[name] = value;
        },
      };
      const context = {
        getType: () => 'http',
        getHandler: () => handler,
        getClass: () => controller,
        switchToHttp: () => ({
          getResponse: () => response,
          getRequest: () => ({ method: 'GET', route: { path: '/x' } }),
        }),
      } as unknown as ExecutionContext;
      await firstValueFrom(interceptor.intercept(context, next));
      return headers;
    };
    expect((await headersFor(BaseController)).Deprecation).toBe('@1782864000');
    expect((await headersFor(ChildController)).Deprecation).toBe('@1782864000');
  });

  it('logs a repeating listener failure once, and again when the failure changes', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      let failure = 'listener boom';
      const interceptor = new DeprecationInterceptor(new Reflector(), {
        onDeprecatedCall: () => {
          throw new Error(failure);
        },
      });
      // A fresh request each time: a hot deprecated route with a permanently
      // broken listener must not log at full request rate.
      const invoke = async () => {
        const context = {
          getType: () => 'http',
          getHandler: () => OrdersController.prototype.list,
          getClass: () => OrdersController,
          switchToHttp: () => ({
            getResponse: () => ({ header: () => undefined }),
            getRequest: () => ({ method: 'GET', route: { path: '/orders' } }),
          }),
        } as unknown as ExecutionContext;
        await firstValueFrom(interceptor.intercept(context, next));
      };

      await invoke();
      await invoke();
      await invoke();
      expect(warn).toHaveBeenCalledTimes(1);

      failure = 'a different boom';
      await invoke();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  describe('failure log suppression', () => {
    let warn: MockInstance<Logger['warn']>;

    beforeEach(() => {
      vi.useFakeTimers();
      warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
      warn.mockRestore();
      vi.useRealTimers();
    });

    function failWith(messages: string[]): () => void {
      let call = 0;
      const { interceptor, context } = createHarness(OrdersController.prototype.list, {
        onDeprecatedCall: () => {
          throw new Error(messages[call++ % messages.length]);
        },
      });
      const request = context.switchToHttp().getRequest<Record<PropertyKey, unknown>>();
      return () => {
        // Every call stands for a new request.
        for (const key of Object.getOwnPropertySymbols(request)) delete request[key];
        interceptor.intercept(context, next);
      };
    }

    it('logs alternating failures once each', () => {
      const invoke = failWith(['a', 'b']);
      for (let i = 0; i < 6; i++) invoke();
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('caps failures whose message is unique to each request', () => {
      const invoke = failWith(Array.from({ length: 50 }, (_, i) => `request ${i}`));
      for (let i = 0; i < 50; i++) invoke();
      expect(warn).toHaveBeenCalledTimes(5);
    });

    it('logs a persisting failure again after a minute', () => {
      const invoke = failWith(['a']);
      invoke();
      vi.advanceTimersByTime(59_999);
      invoke();
      expect(warn).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      invoke();
      expect(warn).toHaveBeenCalledTimes(2);
    });
  });

  it('passes the execution context to onDeprecatedCall', async () => {
    const listener = vi.fn();
    const { interceptor, context } = createHarness(OrdersController.prototype.list, {
      onDeprecatedCall: listener,
    });
    await firstValueFrom(interceptor.intercept(context, next));
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ route: '/orders' }), context);
  });

  it('completes the request even when the execution context itself throws', async () => {
    const interceptor = new DeprecationInterceptor(new Reflector(), {});
    const context = {
      getType: () => {
        throw new Error('context exploded');
      },
    } as unknown as ExecutionContext;
    await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
  });

  it('defaults to an empty configuration when no options are provided', async () => {
    const interceptor = new DeprecationInterceptor(new Reflector());
    const { context, headers } = createHarness(OrdersController.prototype.list);
    await firstValueFrom(interceptor.intercept(context, next));
    expect(headers.Deprecation).toBe('@1782864000');
  });

  it('still writes headers when the adapter exposes no usable request object', async () => {
    const events: DeprecatedCallEvent[] = [];
    const headers: Record<string, string> = {};
    const interceptor = new DeprecationInterceptor(new Reflector(), {
      onDeprecatedCall: (event) => {
        events.push(event);
      },
    });
    const context = {
      getType: () => 'http',
      getHandler: () => OrdersController.prototype.list,
      getClass: () => OrdersController,
      switchToHttp: () => ({
        getResponse: () => ({
          header: (name: string, value: string) => {
            headers[name] = value;
          },
        }),
        getRequest: () => undefined,
      }),
    } as unknown as ExecutionContext;

    await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
    expect(headers.Deprecation).toBe('@1782864000');
    expect(events).toHaveLength(0); // the event has no request to describe
  });

  it('reports UNKNOWN when the request carries no method', async () => {
    const events: DeprecatedCallEvent[] = [];
    const { interceptor, context } = createHarness(
      OrdersController.prototype.list,
      {
        onDeprecatedCall: (event) => {
          events.push(event);
        },
      },
      {},
      'http',
      { route: { path: '/orders' } },
    );
    await firstValueFrom(interceptor.intercept(context, next));
    expect(events[0].method).toBe('UNKNOWN');
  });

  it('falls back to "unknown", never the concrete URL, on unrecognised adapters', async () => {
    const events: DeprecatedCallEvent[] = [];
    const { interceptor, context } = createHarness(
      OrdersController.prototype.list,
      {
        onDeprecatedCall: (event) => {
          events.push(event);
        },
      },
      {},
      'http',
      { method: 'GET', url: '/orders/42?token=secret' },
    );
    await firstValueFrom(interceptor.intercept(context, next));
    expect(events[0].route).toBe('unknown');
  });

  describe('when its own error reporting fails', () => {
    /** Runs `body`, then returns every unhandled rejection seen meanwhile. */
    async function collectUnhandled(body: () => Promise<void>): Promise<unknown[]> {
      const unhandled: unknown[] = [];
      const capture = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', capture);
      try {
        await body();
        await new Promise((resolve) => setImmediate(resolve));
      } finally {
        process.off('unhandledRejection', capture);
      }
      return unhandled;
    }

    const throwingLogger = () =>
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {
        throw new Error('logger transport closed');
      });

    it('contains a rejected listener when the logger throws', async () => {
      const warn = throwingLogger();
      try {
        const unhandled = await collectUnhandled(async () => {
          const { interceptor, context } = createHarness(OrdersController.prototype.list, {
            onDeprecatedCall: async () => {
              throw new Error('async listener boom');
            },
          });
          await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
        });
        expect(unhandled).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        warn.mockRestore();
      }
    });

    it('contains a listener rejection value that cannot be converted to a string', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const unhandled = await collectUnhandled(async () => {
          const { interceptor, context } = createHarness(OrdersController.prototype.list, {
            // A deliberately non-Error rejection value, which is what this test covers.
            // oxlint-disable-next-line typescript/prefer-promise-reject-errors
            onDeprecatedCall: () => Promise.reject(Object.create(null)),
          });
          await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
        });
        expect(unhandled).toEqual([]);
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('onDeprecatedCall listener rejected'),
        );
      } finally {
        warn.mockRestore();
      }
    });

    it('still runs the route handler when the logger throws', async () => {
      const warn = throwingLogger();
      try {
        const { interceptor, context } = createHarness(OrdersController.prototype.list, {
          onDeprecatedCall: () => {
            throw new Error('sync listener boom');
          },
        });
        await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
      } finally {
        warn.mockRestore();
      }
    });

    it('still runs the route handler when a thrown value cannot be converted to a string', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const { interceptor, context, headers } = createHarness(OrdersController.prototype.list, {
          onDeprecatedCall: () => {
            throw Object.create(null);
          },
        });
        await expect(firstValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
        expect(headers.Deprecation).toBe('@1782864000');
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('onDeprecatedCall listener threw'),
        );
      } finally {
        warn.mockRestore();
      }
    });
  });

  it('calls the route handler exactly once, letting its own synchronous throw propagate', () => {
    let calls = 0;
    const throwingNext: CallHandler = {
      handle: () => {
        calls++;
        throw new Error('handler setup failed');
      },
    };
    const { interceptor, context } = createHarness(OrdersController.prototype.list, {
      enabled: false,
    });
    expect(() => interceptor.intercept(context, throwingNext)).toThrow('handler setup failed');
    expect(calls).toBe(1);
  });
});
