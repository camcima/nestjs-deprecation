import 'reflect-metadata';
import type { MockInstance } from 'vitest';
import {
  All,
  Controller,
  Get,
  INestApplication,
  Logger,
  Module,
  Type,
  VersioningType,
} from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  ApiExcludeController,
  ApiExcludeEndpoint,
  ApiResponse,
  DocumentBuilder,
  SwaggerDocumentOptions,
  SwaggerModule,
} from '@nestjs/swagger';
import { Deprecated } from '../../src';
import { applyDeprecationDocs, ApplyDeprecationDocsOptions } from '../../src/swagger';

const DEPRECATION = { deprecatedAt: '2026-07-01T00:00:00Z', sunsetAt: '2027-01-01T00:00:00Z' };

@Controller('internal/orders')
class InternalOrdersController {
  @Get()
  list() {
    return [];
  }
}

@Controller({ path: 'orders', version: '1' })
class OrdersV1Controller {
  @Deprecated(DEPRECATION)
  @Get()
  list() {
    return [];
  }
}

@Controller({ path: 'orders', version: '2' })
class OrdersV2Controller {
  @Get()
  list() {
    return [];
  }
}

interface Setup {
  controllers?: Type<unknown>[];
  imports?: Type<unknown>[];
  configure?: (app: INestApplication) => void;
  documentOptions?: SwaggerDocumentOptions;
  options?: ApplyDeprecationDocsOptions;
}

async function documentFor({
  controllers,
  imports = [],
  configure,
  documentOptions,
  options,
}: Setup) {
  @Module({ imports: [DiscoveryModule, ...imports], controllers })
  class AppModule {}
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configure?.(app);
  await app.init();
  try {
    return applyDeprecationDocs(
      SwaggerModule.createDocument(app, new DocumentBuilder().build(), documentOptions),
      app,
      options,
    );
  } finally {
    await app.close();
  }
}

const headerVersioning = (app: INestApplication) => {
  app.enableVersioning({ type: VersioningType.HEADER, header: 'X-Version' });
};

describe('applyDeprecationDocs operation ownership', () => {
  let warn: MockInstance<Logger['warn']>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('ignores a deprecated endpoint hidden with @ApiExcludeEndpoint()', async () => {
    @Controller('orders')
    class OrdersController {
      @ApiExcludeEndpoint()
      @Deprecated(DEPRECATION)
      @Get()
      list() {
        return [];
      }
    }
    const document = await documentFor({
      controllers: [OrdersController, InternalOrdersController],
    });
    expect(document.paths['/internal/orders'].get?.deprecated).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('ignores a deprecated controller hidden with @ApiExcludeController()', async () => {
    @ApiExcludeController()
    @Deprecated(DEPRECATION)
    @Controller('orders')
    class OrdersController {
      @Get()
      list() {
        return [];
      }
    }
    const document = await documentFor({
      controllers: [OrdersController, InternalOrdersController],
    });
    expect(document.paths['/internal/orders'].get?.deprecated).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('still marks an endpoint whose exclusion is switched off', async () => {
    @ApiExcludeController(false)
    @Controller('orders')
    class OrdersController {
      @ApiExcludeEndpoint(false)
      @Deprecated(DEPRECATION)
      @Get()
      list() {
        return [];
      }
    }
    const document = await documentFor({ controllers: [OrdersController] });
    expect(document.paths['/orders'].get?.deprecated).toBe(true);
  });

  it('never suffix-matches an operation that belongs to another handler', async () => {
    @Module({ controllers: [OrdersV1Controller] })
    class OrdersModule {}
    @Module({ controllers: [InternalOrdersController] })
    class InternalModule {}
    const document = await documentFor({
      imports: [OrdersModule, InternalModule],
      documentOptions: { include: [InternalModule] },
    });
    expect(document.paths['/internal/orders'].get?.deprecated).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No OpenAPI path matches "/orders"'));
  });

  it.each([
    ['live version last', [OrdersV1Controller, OrdersV2Controller]],
    ['deprecated version last', [OrdersV2Controller, OrdersV1Controller]],
  ])('warns and skips when header versions share an operation (%s)', async (_, controllers) => {
    const document = await documentFor({ controllers, configure: headerVersioning });
    expect(document.paths['/orders'].get?.deprecated).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('OrdersV2Controller.list'));
  });

  it('lets the filter settle which header version a document describes', async () => {
    const document = await documentFor({
      controllers: [OrdersV2Controller, OrdersV1Controller],
      configure: headerVersioning,
      options: { filter: (controller) => controller.name !== 'OrdersV2Controller' },
    });
    expect(document.paths['/orders'].get?.deprecated).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('marks a shared operation when every version carries the same deprecation', async () => {
    @Deprecated(DEPRECATION)
    @Controller({ path: 'orders', version: '2' })
    class OrdersV2DeprecatedController {
      @Get()
      list() {
        return [];
      }
    }
    const document = await documentFor({
      controllers: [OrdersV1Controller, OrdersV2DeprecatedController],
      configure: headerVersioning,
    });
    expect(document.paths['/orders'].get?.deprecated).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not let a deprecated @All() route mark a live @Get() on the same path', async () => {
    @Controller('orders')
    class OrdersController {
      @Get()
      list() {
        return [];
      }

      @Deprecated(DEPRECATION)
      @All()
      rest() {
        return [];
      }
    }
    const document = await documentFor({ controllers: [OrdersController] });
    expect(document.paths['/orders'].get?.deprecated).toBeUndefined();
    expect(document.paths['/orders'].post?.deprecated).toBe(true);
  });

  it('does not leak header docs onto live operations sharing a response', async () => {
    @ApiResponse({ status: 404, description: 'Not found' })
    @Controller('orders')
    class OrdersController {
      @Deprecated(DEPRECATION)
      @Get()
      list() {
        return [];
      }

      @Get('fresh')
      fresh() {
        return [];
      }
    }
    const document = await documentFor({ controllers: [OrdersController] });
    expect(document.paths['/orders'].get?.responses['404']).toHaveProperty('headers.Deprecation');
    expect(document.paths['/orders/fresh'].get?.responses['404']).not.toHaveProperty('headers');
  });
});
