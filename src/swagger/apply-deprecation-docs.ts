import {
  INestApplication,
  Logger,
  RequestMethod,
  Type,
  VERSION_NEUTRAL,
  VersioningOptions,
  VersioningType,
} from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_PATH,
  PATH_METADATA,
  VERSION_METADATA,
} from '@nestjs/common/constants';
import {
  ApplicationConfig,
  DiscoveryService,
  MetadataScanner,
  ModulesContainer,
} from '@nestjs/core';
import { DeprecationMetadata } from '../deprecation.interfaces';
import { getDeprecationMetadata } from '../deprecation.metadata';

/**
 * Path-item keys a route can occupy, derived from Nest's own enum so that
 * methods beyond the OpenAPI eight (SEARCH, PROPFIND, ...) — which
 * @nestjs/swagger does emit — are covered without a list to keep in sync.
 */
const ROUTE_METHOD_KEYS: readonly string[] = Object.keys(RequestMethod)
  .filter((key) => Number.isNaN(Number(key)) && key !== 'ALL')
  .map((key) => key.toLowerCase());

/** Set by @ApiExcludeEndpoint() / @ApiExcludeController(); literal, as @nestjs/swagger does not export them. */
const API_EXCLUDE_ENDPOINT = 'swagger/apiExcludeEndpoint';
const API_EXCLUDE_CONTROLLER = 'swagger/apiExcludeController';

const logger = new Logger('applyDeprecationDocs');

/** Structural view of a discovered controller (avoids @nestjs/core internals in public types). */
export interface DiscoveredController {
  // oxlint-disable-next-line typescript/no-unsafe-function-type -- supertype of Nest's InstanceWrapper['metatype']
  metatype?: Type<unknown> | Function | null;
  name?: string;
  /** The declaring module, whose RouterModule path prefixes the controller's routes. */
  // oxlint-disable-next-line typescript/no-unsafe-function-type -- supertype of Nest's Module['metatype']
  host?: { metatype?: Type<unknown> | Function | null } | null;
}

export interface ApplyDeprecationDocsOptions {
  /** Return false to skip a controller. Default: include all. */
  filter?: (controller: DiscoveredController) => boolean;
  /**
   * Emit the `x-sunset` OpenAPI extension on deprecated operations that have a
   * `sunsetAt`. Read by diff tools (oasdiff) to decide whether removing the
   * operation is a breaking change. Default: true. Set false to opt out.
   */
  xSunset?: boolean;
}

/**
 * The subset of an OpenAPI document this transform touches. The path-item
 * value is `object` (not `Record<string, unknown>`) so that interface types
 * without index signatures — like @nestjs/swagger's PathItemObject — satisfy
 * the constraint.
 */
export interface DeprecationDocumentLike {
  paths: Record<string, object>;
}

interface ResponseObjectLike {
  $ref?: string;
  description?: string;
  headers?: Record<string, unknown>;
}

interface OperationObjectLike {
  deprecated?: boolean;
  description?: string;
  responses?: Record<string, ResponseObjectLike>;
  'x-sunset'?: string;
}

/**
 * Marks every @Deprecated() endpoint as deprecated in the GIVEN OpenAPI
 * document, documents the Deprecation/Sunset/Link headers on each of its
 * responses, and stamps the `x-sunset` extension read by diff tools. Pure per-document transform: it never touches decorator
 * metadata, so multiple documents (e.g. filtered public vs. internal) are
 * fully independent, and applying it twice to the same document is a no-op.
 *
 * ```typescript
 * const document = SwaggerModule.createDocument(app, config);
 * SwaggerModule.setup('/api', app, applyDeprecationDocs(document, app));
 * ```
 *
 * Requires DiscoveryModule from @nestjs/core in your application module.
 * Routes are matched by recomputing the Nest route path the way Nest's router
 * does: global prefix, URI version, RouterModule path, controller path,
 * handler path. Anything else falls back to a unique suffix match among the
 * operations no other handler accounts for, and unmatchable handlers are
 * skipped with a warning. So are operations several handlers share, as under
 * header versioning, unless all of them carry the same deprecation.
 */
export function applyDeprecationDocs<TDocument extends DeprecationDocumentLike>(
  document: TDocument,
  app: INestApplication,
  options?: ApplyDeprecationDocsOptions,
): TDocument {
  let discoveryService: DiscoveryService;
  try {
    discoveryService = app.get(DiscoveryService);
  } catch (error) {
    throw new Error(
      'applyDeprecationDocs requires DiscoveryModule. Add DiscoveryModule (from @nestjs/core) to your application module imports.',
      { cause: error },
    );
  }

  const xSunset = options?.xSunset !== false;
  const routes = collectRoutes(discoveryService.getControllers(), app, options?.filter);

  // Every route claims its operations first, deprecated or not, so that a
  // deprecation is only ever applied to an operation known to be its own.
  const claims = new Map<OperationObjectLike, DocumentedRoute[]>();
  const claim = (route: DocumentedRoute, operations: OperationObjectLike[]): void => {
    for (const operation of operations) {
      const claimants = claims.get(operation);
      if (claimants) claimants.push(route);
      else claims.set(operation, [route]);
    }
  };
  const unmatched: DocumentedRoute[] = [];
  for (const route of routes) {
    const pathItem = findExactPathItem(document, route);
    if (pathItem) {
      const operations = operationsOf(pathItem, route.requestMethod);
      claim(route, operations);
      if (operations.length === 0 && route.metadata && !route.filteredOut) {
        logger.warn(
          `OpenAPI path "${route.openApiPath}" has no operation for ${route.where}'s request method; skipping.`,
        );
      }
    } else if (route.metadata && !route.filteredOut) {
      unmatched.push(route);
    }
  }
  const owned = new Set(claims.keys());
  for (const route of unmatched) {
    const pathItem = findPathItemBySuffix(document, route.openApiPath);
    const operations = pathItem
      ? operationsOf(pathItem, route.requestMethod).filter((operation) => !owned.has(operation))
      : [];
    claim(route, operations);
    if (operations.length === 0) {
      logger.warn(
        `No OpenAPI path matches "${route.openApiPath}" for ${route.where}; skipping. It may be missing from this document, or sit under a prefix the application does not report.`,
      );
    }
  }

  for (const [operation, claimants] of claims) {
    const candidates = claimants.filter((route) => !route.filteredOut);
    const metadata = candidates.find((route) => route.metadata)?.metadata;
    if (!metadata) continue;
    if (candidates.some((route) => !isSameDeprecation(route.metadata, metadata))) {
      const handlers = [...new Set(candidates.map((route) => route.where))].join(', ');
      logger.warn(
        `OpenAPI path "${candidates[0].openApiPath}" is shared by ${handlers}, whose deprecations differ; skipping. Use the "filter" option to exclude the controllers this document does not describe.`,
      );
      continue;
    }
    decorateOperation(operation, metadata, xSunset);
  }
  return document;
}

/** A routed handler on one of its paths. */
interface DocumentedRoute {
  /** Path without the global prefix, in OpenAPI syntax. */
  openApiPath: string;
  globalPrefix: string;
  requestMethod: RequestMethod;
  metadata: DeprecationMetadata | undefined;
  /** Excluded by the caller's filter: owns its operation, but is never applied. */
  filteredOut: boolean;
  /** Names the handler in warnings, e.g. "OrdersController.list". */
  where: string;
}

function collectRoutes(
  controllers: DiscoveredController[],
  app: INestApplication,
  filter: ApplyDeprecationDocsOptions['filter'],
): DocumentedRoute[] {
  const scanner = new MetadataScanner();
  const { globalPrefix, uriVersioning } = resolveRouting(app);
  const applicationId = resolveApplicationId(app);
  const routes: DocumentedRoute[] = [];

  for (const controller of controllers) {
    const metatype = controller.metatype;
    if (!metatype || isExcludedController(metatype)) continue;
    const filteredOut = filter !== undefined && !filter(controller);

    const controllerPaths = toPathArray(
      Reflect.getMetadata(PATH_METADATA, metatype) as string | string[] | undefined,
    );
    const modulePath = resolveModulePath(controller, applicationId);
    const controllerVersion: unknown = uriVersioning
      ? (Reflect.getMetadata(VERSION_METADATA, metatype) ?? uriVersioning.defaultVersion)
      : undefined;
    const prototype = metatype.prototype as object | undefined;
    if (!prototype) continue;

    // getAllMethodNames walks the prototype chain, so handlers inherited from
    // a base controller are documented too.
    for (const methodName of scanner.getAllMethodNames(prototype)) {
      const handler = findHandler(prototype, methodName);
      if (!handler || isExcludedEndpoint(handler)) continue;

      const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as
        | RequestMethod
        | undefined;
      if (requestMethod === undefined) continue; // not a routed handler

      const methodPaths = toPathArray(
        Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined,
      );
      // Without these segments a versioned route resolves to the unversioned
      // path, which is an exact match for a different, version-neutral route.
      const versionSegments = uriVersioning
        ? toVersionSegments(
            Reflect.getMetadata(VERSION_METADATA, handler) ?? controllerVersion,
            uriVersioning.prefix,
          )
        : [''];
      for (const versionSegment of versionSegments) {
        for (const controllerPath of controllerPaths) {
          for (const methodPath of methodPaths) {
            routes.push({
              openApiPath: toOpenApiPath(
                `${versionSegment}/${modulePath}/${controllerPath}`,
                methodPath,
              ),
              globalPrefix,
              requestMethod,
              metadata: getDeprecationMetadata(handler, metatype),
              filteredOut,
              where: `${controller.name ?? metatype.name}.${methodName}`,
            });
          }
        }
      }
    }
  }
  return routes;
}

/** Hidden routes have no operation, so any match would be someone else's. */
function isExcludedController(metatype: object): boolean {
  const value = Reflect.getMetadata(API_EXCLUDE_CONTROLLER, metatype) as [boolean] | undefined;
  return value?.[0] === true;
}

function isExcludedEndpoint(handler: object): boolean {
  const value = Reflect.getMetadata(API_EXCLUDE_ENDPOINT, handler) as
    | { disable?: boolean }
    | undefined;
  return value?.disable === true;
}

/** Metadata objects hold only primitives, built in one fixed key order. */
function isSameDeprecation(
  a: DeprecationMetadata | undefined,
  b: DeprecationMetadata | undefined,
): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Resolves an own or inherited method without invoking accessors. */
function findHandler(prototype: object, name: string): object | undefined {
  for (
    let current: object | null = prototype;
    current && current !== Object.prototype;
    current = Object.getPrototypeOf(current) as object | null
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(current, name);
    if (descriptor)
      return typeof descriptor.value === 'function' ? (descriptor.value as object) : undefined;
  }
  return undefined;
}

interface UriVersioning {
  prefix: string;
  defaultVersion: unknown;
}

/**
 * The document paths include an application-wide prefix and URI version
 * segments that route metadata knows nothing about. Reading them from the app
 * makes lookups exact, instead of guessing by suffix and losing to any path
 * that shares one.
 */
function resolveRouting(app: INestApplication): {
  globalPrefix: string;
  uriVersioning?: UriVersioning;
} {
  let config: ApplicationConfig;
  try {
    config = app.get(ApplicationConfig, { strict: false });
  } catch {
    return { globalPrefix: '' }; // older/mocked apps: fall back to suffix matching alone
  }
  const prefix = config.getGlobalPrefix();
  // toOpenApiPath also normalizes the slashes; a prefix may hold parameters.
  const translated = toOpenApiPath(prefix ?? '', '');
  const globalPrefix = translated === '/' ? '' : translated;
  // Optional call: test doubles and older configs may not implement it.
  const versioning: VersioningOptions | undefined = config.getVersioning?.();
  if (versioning?.type !== VersioningType.URI) return { globalPrefix };
  return {
    globalPrefix,
    uriVersioning: {
      // Mirrors Nest's RoutePathFactory: "v" unless overridden, "" when false.
      prefix: versioning.prefix === false ? '' : (versioning.prefix ?? 'v'),
      defaultVersion: versioning.defaultVersion,
    },
  };
}

/** RouterModule stores module paths under a per-application metadata key. */
function resolveApplicationId(app: INestApplication): string | undefined {
  try {
    return app.get(ModulesContainer, { strict: false }).applicationId;
  } catch {
    return undefined;
  }
}

function resolveModulePath(
  controller: DiscoveredController,
  applicationId: string | undefined,
): string {
  const moduleType = controller.host?.metatype;
  if (!moduleType) return '';
  const path: unknown =
    (applicationId === undefined
      ? undefined
      : Reflect.getMetadata(MODULE_PATH + applicationId, moduleType)) ??
    Reflect.getMetadata(MODULE_PATH, moduleType);
  return typeof path === 'string' ? path : '';
}

/** A route's URI version segments; "" is the unversioned (neutral) path. */
function toVersionSegments(version: unknown, prefix: string): string[] {
  if (version === undefined) return [''];
  const versions: unknown[] = Array.isArray(version) ? version : [version];
  return versions.map((v) => (v === VERSION_NEUTRAL ? '' : `${prefix}${String(v)}`));
}

function toPathArray(path: string | string[] | undefined): string[] {
  if (path === undefined) return ['/'];
  return Array.isArray(path) ? path : [path];
}

/** "/orders" + "/:id" -> "/orders/{id}" (Nest route syntax to OpenAPI braces). */
function toOpenApiPath(controllerPath: string, methodPath: string): string {
  const joined = `/${controllerPath}/${methodPath}`.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
  return (
    joined
      // path-to-regexp v8 optional groups: "opt{/:id}" -> "opt/:id"
      .replace(/[{}]/g, '')
      // ":id", Express 4's constrained ":id(\\d+)" and its optional/repeating
      // modifiers ":id?", ":id+", ":id*" -> "{id}", as @nestjs/swagger documents them
      .replace(/:([A-Za-z0-9_]+)(\((?:[^()]|\([^()]*\))*\))?[?+*]?/g, '{$1}')
      // named wildcards: "*splat" -> "{splat}"
      .replace(/\*([A-Za-z0-9_]+)/g, '{$1}')
  );
}

function operationsOf(
  pathItem: Record<string, unknown>,
  requestMethod: RequestMethod,
): OperationObjectLike[] {
  return ROUTE_METHOD_KEYS.filter(
    (method) =>
      pathItem[method] !== undefined &&
      (requestMethod === RequestMethod.ALL ||
        method === RequestMethod[requestMethod]?.toLowerCase()),
  ).map((method) => pathItem[method] as OperationObjectLike);
}

function findExactPathItem(
  document: DeprecationDocumentLike,
  { globalPrefix, openApiPath }: DocumentedRoute,
): Record<string, unknown> | undefined {
  // Nest strips the trailing slash after prefixing, so the root route under
  // "/api" is documented as "/api", not "/api/".
  const prefixed = openApiPath === '/' ? globalPrefix : `${globalPrefix}${openApiPath}`;
  const candidates = (globalPrefix ? [prefixed, openApiPath] : [openApiPath]).flatMap(spellings);
  const match = candidates.find((candidate) => document.paths[candidate]);
  return match === undefined ? undefined : (document.paths[match] as Record<string, unknown>);
}

/**
 * Last resort for prefixes the app does not report: accept a suffix match only
 * when it is unambiguous.
 */
function findPathItemBySuffix(
  document: DeprecationDocumentLike,
  openApiPath: string,
): Record<string, unknown> | undefined {
  if (openApiPath === '/') return undefined;
  const suffixes = spellings(openApiPath);
  const matches = Object.keys(document.paths).filter((path) =>
    suffixes.some((suffix) => path.endsWith(suffix)),
  );
  return matches.length === 1 ? (document.paths[matches[0]] as Record<string, unknown>) : undefined;
}

/**
 * The document keys a path can appear under. A trailing unnamed wildcard
 * stays a literal "*" on Nest 10, while Nest 11+ rewrites it to "{*path}"
 * (LegacyRouteConverter), which @nestjs/swagger documents as "{path}".
 */
function spellings(path: string): string[] {
  return path.endsWith('/*') ? [path, `${path.slice(0, -1)}{path}`] : [path];
}

function decorateOperation(
  operation: OperationObjectLike,
  metadata: DeprecationMetadata,
  xSunset: boolean,
): void {
  // Each step below is idempotent on its own. Inferring "already applied"
  // from the description would skip all of them for a hand-written
  // description that happens to contain the generated text.
  operation.deprecated = true;
  // Date-only (RFC 3339 full-date): the form every oasdiff example uses, and
  // the same slice the description block shows, so the two cannot disagree.
  // A hand-authored value wins, as with the response headers below.
  if (xSunset && metadata.sunsetAtIso && operation['x-sunset'] === undefined) {
    operation['x-sunset'] = metadata.sunsetAtIso.slice(0, 10);
  }
  const block = buildDeprecationBlock(metadata);
  if (!operation.description) {
    operation.description = block;
  } else if (!operation.description.includes(block)) {
    operation.description = `${operation.description}\n\n${block}`;
  }

  // @nestjs/swagger shares response objects between operations (class-level
  // @ApiResponse(), global responses), so build new ones instead of mutating.
  const responses = { ...operation.responses };
  if (Object.keys(responses).length === 0) {
    responses.default = { description: 'Deprecation signalling headers (RFC 9745 / RFC 8594)' };
  }
  const headerDocs = buildHeaderDocs(metadata);
  for (const [status, response] of Object.entries(responses)) {
    if (!response || response.$ref !== undefined) continue; // cannot annotate $ref responses
    const headers = { ...response.headers };
    // HTTP header names are case-insensitive, so a user-authored "link" entry
    // must suppress ours — adding "Link" beside it would leave the document
    // with two definitions of one header.
    const documented = new Set(Object.keys(headers).map((name) => name.toLowerCase()));
    for (const [name, doc] of Object.entries(headerDocs)) {
      if (documented.has(name.toLowerCase())) continue;
      headers[name] = doc;
    }
    responses[status] = { ...response, headers };
  }
  operation.responses = responses;
}

function buildDeprecationBlock(metadata: DeprecationMetadata): string {
  const tense = Date.parse(metadata.deprecatedAtIso) > Date.now() ? 'from' : 'since';
  const lines = [`**Deprecated** ${tense} ${metadata.deprecatedAtIso.slice(0, 10)}.`];
  if (metadata.sunsetAtIso) lines.push(`**Sunset**: ${metadata.sunsetAtIso.slice(0, 10)}.`);
  if (metadata.note) lines.push(metadata.note);
  if (metadata.linkHeader) lines.push(`Links: \`${metadata.linkHeader}\``);
  return lines.join('\n\n');
}

type HeaderDoc = { description: string; schema: { type: 'string'; example: string } };

function buildHeaderDocs(metadata: DeprecationMetadata): Record<string, HeaderDoc> {
  const headers: Record<string, HeaderDoc> = {
    Deprecation: {
      description: 'RFC 9745 deprecation date (structured-field date, unix seconds)',
      schema: { type: 'string', example: metadata.deprecationHeader },
    },
  };
  if (metadata.sunsetHeader) {
    headers.Sunset = {
      description: 'RFC 8594 sunset date (HTTP-date): when the endpoint stops working',
      schema: { type: 'string', example: metadata.sunsetHeader },
    };
  }
  if (metadata.linkHeader) {
    headers.Link = {
      description: 'RFC 8288 links: deprecation documentation and successor version',
      schema: { type: 'string', example: metadata.linkHeader },
    };
  }
  return headers;
}
