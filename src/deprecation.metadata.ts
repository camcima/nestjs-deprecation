import { assertKnownOptions } from './assert-known-options';
import {
  buildLinkHeaderValue,
  LinkRelation,
  toDeprecationHeaderValue,
  toSunsetHeaderValue,
} from './header-values';
import { DEPRECATION_METADATA_KEY } from './deprecation.constants';
import { DeprecatedOptions, DeprecationMetadata } from './deprecation.interfaces';

const KNOWN_OPTIONS: Record<keyof DeprecatedOptions, true> = {
  deprecatedAt: true,
  sunsetAt: true,
  link: true,
  successor: true,
  links: true,
  note: true,
};

const KNOWN_LINK_OPTIONS: Record<keyof LinkRelation, true> = { rel: true, href: true, type: true };

/**
 * Validates DeprecatedOptions and precomputes the frozen wire values.
 * Throws at decoration time (i.e. app boot), never at request time.
 * `where` names the decorated target for error messages, e.g. "OrdersController.list".
 */
export function buildDeprecationMetadata(
  options: DeprecatedOptions,
  where: string,
): DeprecationMetadata {
  // Every option is read exactly once, and only those reads are validated and
  // emitted: an accessor returning a different value on a later read must not
  // be able to slip past validation.
  const { deprecatedAt: rawDeprecatedAt, sunsetAt: rawSunsetAt, link, successor, note } = options;
  const customLinks: unknown = options.links;
  assertKnownOptions<DeprecatedOptions>(options, KNOWN_OPTIONS, `${where}:`);

  const deprecatedAt = parseDateOption(rawDeprecatedAt, 'deprecatedAt', where);
  const sunsetAt =
    rawSunsetAt === undefined ? undefined : parseDateOption(rawSunsetAt, 'sunsetAt', where);

  if (sunsetAt && sunsetAt.getTime() < deprecatedAt.getTime()) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "sunsetAt" must not be earlier than "deprecatedAt" (RFC 9745).`,
    );
  }

  if (note !== undefined && typeof note !== 'string') {
    throw new Error(`[nestjs-deprecation] ${where}: "note" must be a string.`);
  }
  if (customLinks !== undefined && !Array.isArray(customLinks)) {
    throw new Error(`[nestjs-deprecation] ${where}: "links" must be an array.`);
  }

  const links: LinkRelation[] = [];
  if (link !== undefined) {
    links.push({ rel: 'deprecation', href: assertHref(link, 'link', where) });
  }
  if (successor !== undefined) {
    links.push({ rel: 'successor-version', href: assertHref(successor, 'successor', where) });
  }
  const shorthandRels = new Set(links.map((entry) => entry.rel));
  /** Lowercased relation types emitted so far. */
  const seenRels = new Set(shorthandRels);
  for (const [index, custom] of ((customLinks ?? []) as unknown[]).entries()) {
    if (typeof custom !== 'object' || custom === null) {
      throw new Error(`[nestjs-deprecation] ${where}: "links[${index}]" must be an object.`);
    }
    assertKnownOptions<LinkRelation>(custom, KNOWN_LINK_OPTIONS, `${where}: "links[${index}]" has`);
    const { rel, href, type } = custom as Record<string, unknown>;
    if (typeof rel !== 'string' || rel.length === 0) {
      throw new Error(
        `[nestjs-deprecation] ${where}: "links[${index}].rel" must be a non-empty string.`,
      );
    }
    const relTypes = parseRelTypes(
      assertQuotedParamSafe(rel, `links[${index}].rel`, where),
      `links[${index}].rel`,
      where,
    );
    for (const relType of relTypes) {
      assertSingletonRel(relType, seenRels, shorthandRels, `links[${index}].rel`, where);
    }
    for (const relType of relTypes) seenRels.add(relType.toLowerCase());
    links.push({
      rel: relTypes.join(' '),
      href: assertHref(href, `links[${index}].href`, where),
      type:
        type === undefined
          ? undefined
          : assertMediaType(
              assertQuotedParamSafe(type, `links[${index}].type`, where),
              `links[${index}].type`,
              where,
            ),
    });
  }

  return Object.freeze({
    deprecationHeader: toDeprecationHeaderValue(deprecatedAt),
    sunsetHeader: sunsetAt ? toSunsetHeaderValue(sunsetAt) : undefined,
    linkHeader: links.length > 0 ? buildLinkHeaderValue(links) : undefined,
    deprecatedAtIso: deprecatedAt.toISOString(),
    sunsetAtIso: sunsetAt?.toISOString(),
    sunsetEpochMs: sunsetAt?.getTime(),
    note,
  });
}

/**
 * Class-level metadata of `controller` itself, never of a base class:
 * Reflect.getMetadata walks the constructor chain, so a successor extending a
 * deprecated controller (OrdersV2 extends OrdersV1) would otherwise announce
 * the predecessor's Sunset date. A method-level decorator still follows its
 * method into subclasses that inherit it, since they share the function.
 */
export function ownClassMetadata(controller: object): DeprecationMetadata | undefined {
  return Reflect.getOwnMetadata(DEPRECATION_METADATA_KEY, controller) as
    | DeprecationMetadata
    | undefined;
}

/**
 * The deprecation in effect for a route: the handler's own @Deprecated(), or
 * else the one on `controller` itself. For guards and interceptors that act on
 * deprecations, e.g. to answer 410 Gone past the sunset date.
 */
export function getDeprecationMetadata(
  handler: object,
  controller: object,
): DeprecationMetadata | undefined {
  return (
    (Reflect.getMetadata(DEPRECATION_METADATA_KEY, handler) as DeprecationMetadata | undefined) ??
    ownClassMetadata(controller)
  );
}

/**
 * RFC 9745 allows at most one "deprecation" relation, and a single successor is
 * the only reading that makes "successor-version" actionable. Both have a
 * dedicated shorthand option, so a duplicate is always a configuration mistake.
 */
const SINGLETON_RELS = new Map([
  ['deprecation', 'link'],
  ['successor-version', 'successor'],
]);

/**
 * RFC 8288: rel is a space-separated list of relation types. Spacing is
 * normalized for the wire; case is kept, since extension relation types are
 * URIs, but comparisons are case-insensitive.
 */
function parseRelTypes(rel: string, option: string, where: string): string[] {
  // Inside the quoted string these are inert to a conformant parser, but a
  // naive one splits the header on them, letting rel="alternate;
  // rel=successor-version" claim a relation the singleton check rejects.
  // Neither occurs in a registered relation type.
  if (/[,;]/.test(rel)) {
    throw new Error(`[nestjs-deprecation] ${where}: "${option}" must not contain "," or ";".`);
  }
  const relTypes = rel.split(' ').filter((relType) => relType.length > 0);
  if (relTypes.length === 0) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must contain at least one relation type.`,
    );
  }
  return relTypes;
}

/** RFC 9110 tchar, minus the backtick (rejected separately for Swagger). */
const TOKEN = "[!#$%&'*+.^_|~0-9A-Za-z-]+";
/** RFC 9110 §8.3.1 media-type; parameter values are tokens, as quotes are rejected. */
const MEDIA_TYPE = new RegExp(`^${TOKEN}/${TOKEN}(?: *; *${TOKEN}=${TOKEN})*$`);
/** RFC 8288 link parameters: a media-type parameter by one of these names would set it. */
const LINK_PARAMS = new Set(['rel', 'rev', 'anchor', 'type', 'title', 'hreflang', 'media']);

/**
 * type is emitted as a quoted string, but naive parsers split the header on
 * ";" regardless, so type="text/html; rel=successor-version" would override
 * the link's relation. Parsing it as a media type keeps genuine parameters
 * (charset, version) while rejecting ones that collide with link parameters.
 */
function assertMediaType(type: string, option: string, where: string): string {
  if (!MEDIA_TYPE.test(type)) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must be a media type such as text/html or text/html; charset=utf-8, got: ${type}`,
    );
  }
  for (const parameter of type.split(';').slice(1)) {
    // "title*" is the extended form of "title" (RFC 8187).
    const name = parameter.split('=')[0].trim().toLowerCase().replace(/\*$/, '');
    if (LINK_PARAMS.has(name)) {
      throw new Error(
        `[nestjs-deprecation] ${where}: "${option}" must not set the link parameter "${name}".`,
      );
    }
  }
  return type;
}

function assertSingletonRel(
  relType: string,
  seenRels: ReadonlySet<string>,
  shorthandRels: ReadonlySet<string>,
  option: string,
  where: string,
): void {
  const normalized = relType.toLowerCase();
  const shorthandOption = SINGLETON_RELS.get(normalized);
  if (shorthandOption === undefined || !seenRels.has(normalized)) return;
  const source = shorthandRels.has(normalized)
    ? `the "${shorthandOption}" option`
    : 'an earlier "links" entry';
  throw new Error(
    `[nestjs-deprecation] ${where}: "${option}" is redundant — only one "${normalized}" link relation is allowed (RFC 9745), and it is already provided by ${source}.`,
  );
}

/**
 * The accepted string grammar: an RFC 3339 full-date, optionally followed by a
 * time and a UTC offset ("Z"/"z", "+hh:mm" or "+hhmm"). Anything else is left
 * to Date's implementation-defined fallback parser, which reads most forms in
 * the server's local timezone, so it is rejected instead.
 */
const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})?)?$/;

/** A Date object skips the ISO_DATE grammar, so its year is bounded here. */
const YEAR_10000 = Date.UTC(10000, 0, 1);

function parseDateOption(value: unknown, option: string, where: string): Date {
  if (!(value instanceof Date) && typeof value !== 'string') {
    const hint =
      typeof value === 'number'
        ? ' Unix timestamps are not accepted — pass new Date(seconds * 1000) instead.'
        : '';
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must be a Date or an ISO 8601 string, got: ${
        value === null ? 'null' : typeof value
      }.${hint}`,
    );
  }
  if (typeof value === 'string') assertIsoDateString(value, option, where);
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" is not a valid date: ${String(value)}`,
    );
  }
  if (date.getTime() >= YEAR_10000) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must not be after 9999-12-31 (the Sunset header and ISO dates carry a four-digit year).`,
    );
  }
  if (date.getTime() < 0) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must not be before 1970-01-01 (structured-field dates are unix timestamps).`,
    );
  }
  // The emitted formats (RFC 9745 unix seconds, RFC 8594 IMF-fixdate) are
  // second-granular. Truncate once here so every derived value — headers,
  // ISO strings, sunsetEpochMs, isPastSunset — agrees exactly.
  return new Date(Math.trunc(date.getTime() / 1000) * 1000);
}

function assertIsoDateString(value: string, option: string, where: string): void {
  const match = ISO_DATE.exec(value);
  if (!match) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must be an ISO 8601 date (2026-07-01) or date-time with a timezone designator (2026-07-01T00:00:00Z), got: ${value}`,
    );
  }
  // A date-time without an offset is parsed in the server's local timezone, so
  // the emitted header would depend on where the app runs. Date-only strings
  // are unambiguous (UTC) and stay allowed.
  if (value.length > 10 && match[4] === undefined) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must include a timezone designator ("Z" or an offset such as "+02:00"), got: ${value}. Without one the value is interpreted in the server's local timezone.`,
    );
  }
  // Date() rolls impossible days over (2026-02-30 becomes March 2) rather
  // than failing, so check the calendar date as written.
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) {
    throw new Error(`[nestjs-deprecation] ${where}: "${option}" is not a valid date: ${value}`);
  }
}

function assertHref(href: unknown, option: string, where: string): string {
  if (typeof href !== 'string') {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must be a string, got: ${typeof href}`,
    );
  }
  // "//host/path" is a network-path reference: it looks like an absolute path
  // but resolves to a different origin, so a stray slash silently retargets the
  // link. Require an explicit scheme instead.
  if (href.startsWith('//')) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must be an absolute URL (with a scheme) or an absolute path; protocol-relative references such as ${href} are not allowed.`,
    );
  }
  if (!href.startsWith('/')) {
    const protocol = parseProtocol(href);
    if (protocol === undefined) {
      throw new Error(
        `[nestjs-deprecation] ${where}: "${option}" must be a valid URL or absolute path, got: ${String(href)}`,
      );
    }
    // Consumers render these targets as links (docs portals, dashboards,
    // migration tooling), where javascript: or data: would execute.
    if (protocol !== 'http:' && protocol !== 'https:') {
      throw new Error(
        `[nestjs-deprecation] ${where}: "${option}" must be an http(s) URL or an absolute path, got scheme: ${protocol}`,
      );
    }
    // new URL() repairs "http:/v2/orders" to host "v2", but the value is sent
    // as written, where it is most likely a mistyped path.
    if (!/^https?:\/\/[^/]/i.test(href)) {
      throw new Error(
        `[nestjs-deprecation] ${where}: "${option}" must start with "http://" or "https://" followed by a host, or be an absolute path, got: ${href}`,
      );
    }
  }
  // RFC 8288 wraps the target in <...>, where whitespace, control characters
  // and < > " \ cannot appear raw in a URI-reference, and a URI-reference is
  // ASCII by definition. Non-ASCII would also fail at send time: Node rejects
  // it (a 500 under Fastify, which validates after the interceptor has run)
  // or mis-encodes Latin-1. Require pre-encoded input. A backtick is not a
  // URI character either, and would end the Swagger code span early.
  if (/[^\x21-\x7E]|[<>"\\`]/.test(href)) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must not contain whitespace, control characters, non-ASCII characters, or any of < > " \\ \` — percent-encode them instead`,
    );
  }
  return href;
}

function parseProtocol(href: string): string | undefined {
  try {
    return new URL(href).protocol;
  } catch {
    return undefined;
  }
}

/**
 * rel/type are emitted inside HTTP quoted-strings, where control characters,
 * double quotes and backslashes cannot appear raw (RFC 9110 §5.6.4). The
 * obs-text range that grammar still tolerates is rejected too: Node refuses
 * most of it and Fastify mis-encodes the rest. Angle brackets never occur in
 * a relation or media type, and admitting them would let a value smuggle a
 * decoy "<url>" to clients that split the header on commas; a backtick would
 * end the Swagger code span early.
 */
function assertQuotedParamSafe(value: unknown, option: string, where: string): string {
  if (typeof value !== 'string') {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must be a string, got: ${typeof value}`,
    );
  }
  if (/[^\x20-\x7E]|["\\<>`]/.test(value)) {
    throw new Error(
      `[nestjs-deprecation] ${where}: "${option}" must not contain control characters, non-ASCII characters, double quotes, backslashes, or any of < > \``,
    );
  }
  return value;
}
