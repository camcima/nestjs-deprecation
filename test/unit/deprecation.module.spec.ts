import 'reflect-metadata';
import { Injectable, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { DEPRECATION_MODULE_OPTIONS } from '../../src/deprecation.constants';
import { DeprecationInterceptor } from '../../src/deprecation.interceptor';
import {
  DeprecationModuleOptions,
  DeprecationOptionsFactory,
} from '../../src/deprecation.interfaces';
import { DeprecationModule } from '../../src/deprecation.module';

describe('DeprecationModule', () => {
  it('forRoot provides the options and registers a global interceptor', async () => {
    const listener = () => undefined;
    const moduleRef = await Test.createTestingModule({
      imports: [DeprecationModule.forRoot({ enabled: true, onDeprecatedCall: listener })],
    }).compile();

    const options = moduleRef.get<DeprecationModuleOptions>(DEPRECATION_MODULE_OPTIONS);
    expect(options).toEqual({ enabled: true, onDeprecatedCall: listener });

    const dynamicModule = DeprecationModule.forRoot();
    expect(dynamicModule.providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provide: APP_INTERCEPTOR, useClass: DeprecationInterceptor }),
      ]),
    );
  });

  it('forRoot defaults to empty options', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DeprecationModule.forRoot()],
    }).compile();
    expect(moduleRef.get<DeprecationModuleOptions>(DEPRECATION_MODULE_OPTIONS)).toEqual({});
  });

  it('omits the global interceptor when disabled synchronously', () => {
    const dynamicModule = DeprecationModule.forRoot({ enabled: false });
    expect(dynamicModule.providers).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ provide: APP_INTERCEPTOR })]),
    );
  });

  it('keeps the interceptor for forRootAsync, where enabled is unknown until runtime', () => {
    const dynamicModule = DeprecationModule.forRootAsync({
      useFactory: async () => ({ enabled: false }),
    });
    expect(dynamicModule.providers).toEqual(
      expect.arrayContaining([expect.objectContaining({ provide: APP_INTERCEPTOR })]),
    );
  });

  it('validates synchronous options when the module is defined', () => {
    expect(() => DeprecationModule.forRoot({ onDeprecatedCall: 'nope' } as never)).toThrow(
      /"onDeprecatedCall" must be a function/,
    );
    expect(() => DeprecationModule.forRoot({ enabled: 'yes' } as never)).toThrow(
      /"enabled" must be a boolean/,
    );
  });

  describe('rejects unknown options', () => {
    // A misspelled onDeprecatedCall would otherwise disable telemetry silently.
    const misspelled = { onDeprecatedCal: () => undefined, enabld: true } as never;
    const expected = /unknown options "onDeprecatedCal", "enabld".*"enabled".*"onDeprecatedCall"/;

    it('from forRoot, when the module is defined', () => {
      expect(() => DeprecationModule.forRoot(misspelled)).toThrow(expected);
    });

    it('from a forRootAsync factory, when the app boots', async () => {
      await expect(
        Test.createTestingModule({
          imports: [DeprecationModule.forRootAsync({ useFactory: () => misspelled })],
        }).compile(),
      ).rejects.toThrow(expected);
    });

    it('but accepts known options set to undefined', () => {
      expect(() =>
        DeprecationModule.forRoot({ enabled: undefined, onDeprecatedCall: undefined }),
      ).not.toThrow();
    });
  });

  it('forRootAsync resolves options from a useClass options factory', async () => {
    class DeprecationConfig implements DeprecationOptionsFactory {
      createDeprecationOptions(): DeprecationModuleOptions {
        return { enabled: false };
      }
    }
    const moduleRef = await Test.createTestingModule({
      imports: [DeprecationModule.forRootAsync({ useClass: DeprecationConfig })],
    }).compile();
    expect(moduleRef.get<DeprecationModuleOptions>(DEPRECATION_MODULE_OPTIONS)).toEqual({
      enabled: false,
    });
  });

  it('forRootAsync resolves options from a useExisting provider', async () => {
    @Injectable()
    class DeprecationConfig implements DeprecationOptionsFactory {
      async createDeprecationOptions(): Promise<DeprecationModuleOptions> {
        return { enabled: true };
      }
    }
    @Module({ providers: [DeprecationConfig], exports: [DeprecationConfig] })
    class ConfigModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [
        DeprecationModule.forRootAsync({
          imports: [ConfigModule],
          useExisting: DeprecationConfig,
        }),
      ],
    }).compile();
    expect(moduleRef.get<DeprecationModuleOptions>(DEPRECATION_MODULE_OPTIONS)).toEqual({
      enabled: true,
    });
  });

  it('forRootAsync requires one of useFactory, useClass or useExisting', () => {
    expect(() => DeprecationModule.forRootAsync({})).toThrow(
      /requires "useFactory", "useClass", or "useExisting"/,
    );
  });

  describe('forRootAsync rejects options that resolve to undefined', () => {
    // A missing config key (cfg.get('deprecation')) must fail the boot, not
    // start an app whose telemetry listener is silently never set.
    const expected = /options must be an object, got: undefined/;

    it('from a factory', async () => {
      await expect(
        Test.createTestingModule({
          imports: [DeprecationModule.forRootAsync({ useFactory: () => undefined as never })],
        }).compile(),
      ).rejects.toThrow(expected);
    });

    it('from an async factory', async () => {
      await expect(
        Test.createTestingModule({
          imports: [DeprecationModule.forRootAsync({ useFactory: async () => undefined as never })],
        }).compile(),
      ).rejects.toThrow(expected);
    });

    it('from an options-factory class', async () => {
      class DeprecationConfig implements DeprecationOptionsFactory {
        createDeprecationOptions(): DeprecationModuleOptions {
          return undefined as never;
        }
      }
      await expect(
        Test.createTestingModule({
          imports: [DeprecationModule.forRootAsync({ useClass: DeprecationConfig })],
        }).compile(),
      ).rejects.toThrow(expected);
    });
  });

  it('forRootAsync passes injected dependencies to the factory', async () => {
    const CONFIG = Symbol('config');
    @Module({ providers: [{ provide: CONFIG, useValue: { enabled: false } }], exports: [CONFIG] })
    class ConfigModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [
        DeprecationModule.forRootAsync({
          imports: [ConfigModule],
          inject: [CONFIG],
          useFactory: (config: DeprecationModuleOptions) => config,
        }),
      ],
    }).compile();
    expect(moduleRef.get<DeprecationModuleOptions>(DEPRECATION_MODULE_OPTIONS)).toEqual({
      enabled: false,
    });
  });

  it('forRootAsync resolves options from a factory', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        DeprecationModule.forRootAsync({
          useFactory: async () => ({ enabled: false }),
        }),
      ],
    }).compile();
    expect(moduleRef.get<DeprecationModuleOptions>(DEPRECATION_MODULE_OPTIONS)).toEqual({
      enabled: false,
    });

    const dynamicModule = DeprecationModule.forRootAsync({
      useFactory: async () => ({ enabled: false }),
    });
    expect(dynamicModule.providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provide: APP_INTERCEPTOR, useClass: DeprecationInterceptor }),
      ]),
    );
  });

  it('forRootAsync rejects more than one of useFactory, useClass and useExisting', () => {
    class DeprecationConfig implements DeprecationOptionsFactory {
      createDeprecationOptions(): DeprecationModuleOptions {
        return {};
      }
    }
    const message = /accepts exactly one of "useFactory", "useClass", or "useExisting"/;
    expect(() =>
      DeprecationModule.forRootAsync({ useFactory: () => ({}), useClass: DeprecationConfig }),
    ).toThrow(message);
    expect(() =>
      DeprecationModule.forRootAsync({
        useClass: DeprecationConfig,
        useExisting: DeprecationConfig,
      }),
    ).toThrow(message);
  });

  it.each([undefined, null, 'nope'])('forRootAsync rejects %j as its argument', (value) => {
    expect(() => DeprecationModule.forRootAsync(value as never)).toThrow(
      /\[nestjs-deprecation\] DeprecationModule\.forRootAsync\(\) expects an options object/,
    );
  });
});
