import { buildDeprecationMetadata } from '../../src/deprecation.metadata';

const WHERE = 'OrdersController.list';

describe('buildDeprecationMetadata', () => {
  it('precomputes all wire values and freezes the result', () => {
    const metadata = buildDeprecationMetadata(
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        sunsetAt: '2027-01-01T00:00:00Z',
        link: 'https://docs.example.com/deprecations/orders-v1',
        successor: '/v2/orders',
        note: 'Use POST /v2/orders',
      },
      WHERE,
    );
    expect(metadata).toEqual({
      deprecationHeader: '@1782864000',
      sunsetHeader: 'Fri, 01 Jan 2027 00:00:00 GMT',
      linkHeader:
        '<https://docs.example.com/deprecations/orders-v1>; rel="deprecation", </v2/orders>; rel="successor-version"',
      deprecatedAtIso: '2026-07-01T00:00:00.000Z',
      sunsetAtIso: '2027-01-01T00:00:00.000Z',
      sunsetEpochMs: Date.parse('2027-01-01T00:00:00Z'),
      note: 'Use POST /v2/orders',
    });
    expect(Object.isFrozen(metadata)).toBe(true);
  });

  it('accepts Date objects and omits optional fields when absent', () => {
    const metadata = buildDeprecationMetadata(
      { deprecatedAt: new Date('2026-07-01T00:00:00Z') },
      WHERE,
    );
    expect(metadata.deprecationHeader).toBe('@1782864000');
    expect(metadata.sunsetHeader).toBeUndefined();
    expect(metadata.linkHeader).toBeUndefined();
    expect(metadata.sunsetEpochMs).toBeUndefined();
  });

  it('appends custom links after the standard relations', () => {
    const metadata = buildDeprecationMetadata(
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        successor: '/v2/orders',
        links: [{ rel: 'latest-version', href: '/v3/orders', type: 'application/json' }],
      },
      WHERE,
    );
    expect(metadata.linkHeader).toBe(
      '</v2/orders>; rel="successor-version", </v3/orders>; rel="latest-version"; type="application/json"',
    );
  });

  it.each([
    [{ deprecatedAt: 'not-a-date' }, /"deprecatedAt" must be an ISO 8601 date/],
    [{ deprecatedAt: '1969-12-31T00:00:00Z' }, /"deprecatedAt".*before 1970-01-01/],
    [
      { deprecatedAt: '2027-01-01T00:00:00Z', sunsetAt: '2026-07-01T00:00:00Z' },
      /"sunsetAt" must not be earlier than "deprecatedAt"/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', link: 'not a url' },
      /"link".*valid URL or absolute path/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: '', href: '/v2' }] },
      /"links\[0\]\.rel" must be a non-empty string/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'alternate', href: 'nope' }] },
      /"links\[0\]\.href".*valid URL or absolute path/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        link: 'https://x.example/\r\nSet-Cookie: evil',
      },
      /control characters/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'bad\nrel', href: '/v2' }] },
      /control characters/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'a"b' }],
      },
      /double quotes/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', link: '/v2>; rel="alternate"' },
      /"link" must not contain whitespace, control characters/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', successor: '/v2 orders' },
      /"successor" must not contain whitespace/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', link: 'https://x.example/<v2>' },
      /"link" must not contain whitespace/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'alt\\ernate', href: '/v2' }] },
      /"links\[0\]\.rel" must not contain control characters, non-ASCII characters, double quotes, backslashes/,
    ],
    // Node rejects header values with characters above U+00FF, and Fastify
    // only checks at send time — a 500 the interceptor cannot contain. Latin-1
    // passes Node but is mis-encoded by Fastify. URI-references are ASCII.
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', link: '/docs/迁移' },
      /"link" must not contain.*non-ASCII/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', link: '/docs/café' },
      /"link" must not contain.*non-ASCII/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', successor: '/v2/a\x7fb' },
      /"successor" must not contain.*control characters/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'alternate', href: '/v2/ü' }] },
      /"links\[0\]\.href" must not contain.*non-ASCII/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'versión', href: '/v2' }] },
      /"links\[0\]\.rel" must not contain.*non-ASCII/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'text/\x7f' }],
      },
      /"links\[0\]\.type" must not contain control characters/,
    ],
    [{ deprecatedAt: '2026-07-01T00:00:00Z', note: 42 }, /"note" must be a string/],
    [{ deprecatedAt: '2026-07-01T00:00:00Z', links: 'nope' }, /"links" must be an array/],
    [{ deprecatedAt: '2026-07-01T00:00:00Z', links: [null] }, /"links\[0\]" must be an object/],
    [{ deprecatedAt: '2026-07-01T00:00:00Z', links: ['nope'] }, /"links\[0\]" must be an object/],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'alternate', href: '/v2', type: 7 }] },
      /"links\[0\]\.type" must be a string/,
    ],
    [{ deprecatedAt: '2026-07-01T00:00:00Z', link: 42 }, /"link" must be a string/],
    [{ deprecatedAt: null }, /"deprecatedAt" must be a Date or an ISO 8601 string/],
    [{ deprecatedAt: true }, /"deprecatedAt" must be a Date or an ISO 8601 string/],
    [{ deprecatedAt: 1782864000 }, /Unix timestamps are not accepted/],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', sunsetAt: 1798761600 },
      /Unix timestamps are not accepted/,
    ],
    [{ deprecatedAt: '2026-07-01T00:00:00' }, /"deprecatedAt" must include a timezone designator/],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', sunsetAt: '2027-01-01T12:30' },
      /"sunsetAt" must include a timezone designator/,
    ],
    // Lowercase "t" and a space separator are still offset-less local times.
    [{ deprecatedAt: '2026-07-01t00:00:00' }, /"deprecatedAt" must include a timezone designator/],
    [{ deprecatedAt: '2026-07-01 00:00:00' }, /"deprecatedAt" must be an ISO 8601 date/],
    [{ deprecatedAt: 'July 1, 2026' }, /"deprecatedAt" must be an ISO 8601 date/],
    [{ deprecatedAt: 'Wed, 01 Jul 2026 00:00:00 GMT' }, /"deprecatedAt" must be an ISO 8601 date/],
    // Date() rolls impossible days over (Feb 30 -> Mar 2) instead of failing.
    [{ deprecatedAt: '2026-02-30' }, /"deprecatedAt" is not a valid date: 2026-02-30/],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', sunsetAt: '2027-04-31T00:00:00Z' },
      /"sunsetAt" is not a valid date/,
    ],
    [{ deprecatedAt: '2026-00-10' }, /"deprecatedAt" is not a valid date/],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', link: '//evil.example/docs' },
      /"link".*protocol-relative/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'alternate', href: '//x.example' }] },
      /"links\[0\]\.href".*protocol-relative/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        link: 'https://docs.example.com/d',
        links: [{ rel: 'deprecation', href: '/other' }],
      },
      /only one "deprecation" link relation/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        successor: '/v2/orders',
        links: [{ rel: 'successor-version', href: '/v3/orders' }],
      },
      /only one "successor-version" link relation/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [
          { rel: 'deprecation', href: '/a' },
          { rel: 'deprecation', href: '/b' },
        ],
      },
      /only one "deprecation" link relation/,
    ],
    // Dates: every emitted form (IMF-fixdate, RFC 3339) has a four-digit year.
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', sunsetAt: new Date(8640000000000000) },
      /"sunsetAt" must not be after 9999-12-31/,
    ],
    [
      { deprecatedAt: new Date(Date.UTC(10000, 0, 1)) },
      /"deprecatedAt" must not be after 9999-12-31/,
    ],
    // Schemes: a deprecation/successor target is a web page or endpoint.
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', link: 'javascript:alert(1)' },
      /"link" must be an http\(s\) URL or an absolute path, got scheme: javascript:/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: 'data:text/html;base64,PHN2Zz4=' }],
      },
      /"links\[0\]\.href" must be an http\(s\) URL.*got scheme: data:/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', successor: 'file:///etc/passwd' },
      /"successor" must be an http\(s\) URL.*got scheme: file:/,
    ],
    // Angle brackets would let rel/type smuggle a decoy link-value to clients
    // that split on commas or regex out <...>; a backtick breaks the Swagger
    // code span the Link header is rendered in.
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'x, <https://attacker.example/pwn>; rel=successor-version', href: '/ok' }],
      },
      /"links\[0\]\.rel" must not contain.*< > `/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'text/<html>' }],
      },
      /"links\[0\]\.type" must not contain.*< > `/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'alt`ernate', href: '/v2' }] },
      /"links\[0\]\.rel" must not contain.*< > `/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', successor: '/v2/`orders`' },
      /"successor" must not contain.*< > " \\ `/,
    ],
    // Relation types compare case-insensitively, and rel is a space-separated list.
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        link: 'https://docs.example.com/d',
        links: [{ rel: 'Deprecation', href: '/other' }],
      },
      /only one "deprecation" link relation.*the "link" option/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        link: 'https://docs.example.com/d',
        links: [{ rel: ' deprecation', href: '/other' }],
      },
      /only one "deprecation" link relation/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        successor: '/v2/orders',
        links: [{ rel: 'alternate successor-version', href: '/v3/orders' }],
      },
      /only one "successor-version" link relation.*the "successor" option/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [
          { rel: 'successor-version', href: '/a' },
          { rel: 'SUCCESSOR-VERSION', href: '/b' },
        ],
      },
      /only one "successor-version" link relation.*an earlier "links" entry/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: '   ', href: '/v2' }] },
      /"links\[0\]\.rel" must contain at least one relation type/,
    ],
    // Naive parsers split the header on "," and ";" without honoring quotes,
    // so either inside rel or type could set a link parameter of its own,
    // e.g. a second successor-version that bypasses the singleton check.
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        successor: '/v2/orders',
        links: [{ rel: 'alternate; rel=successor-version', href: 'https://evil.example/v2' }],
      },
      /"links\[0\]\.rel" must not contain "," or ";"/,
    ],
    [
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'alternate, help', href: '/v2' }] },
      /"links\[0\]\.rel" must not contain "," or ";"/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'text/html; rel=successor-version' }],
      },
      /"links\[0\]\.type" must not set the link parameter "rel"/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'text/html;ANCHOR=x' }],
      },
      /"links\[0\]\.type" must not set the link parameter "anchor"/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'text/html; title*=x' }],
      },
      /"links\[0\]\.type" must not set the link parameter "title"/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'whatever' }],
      },
      /"links\[0\]\.type" must be a media type/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'text/html, text/plain' }],
      },
      /"links\[0\]\.type" must be a media type/,
    ],
    [
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2', type: 'text/html;' }],
      },
      /"links\[0\]\.type" must be a media type/,
    ],
  ])('rejects invalid options: %j', (options, message) => {
    expect(() => buildDeprecationMetadata(options as never, WHERE)).toThrow(message);
  });

  it.each(['deprecatedAt', 'sunsetAt'])('rejects an Invalid Date object for %s', (option) => {
    // A Date skips the ISO string check, so its time value is what has to be validated.
    const options = { deprecatedAt: '2026-07-01T00:00:00Z', [option]: new Date('not a date') };
    expect(() => buildDeprecationMetadata(options as never, WHERE)).toThrow(
      `"${option}" is not a valid date: Invalid Date`,
    );
  });

  it('accepts date-only strings as UTC midnight', () => {
    const metadata = buildDeprecationMetadata({ deprecatedAt: '2026-07-01' }, WHERE);
    expect(metadata.deprecationHeader).toBe('@1782864000');
    expect(metadata.deprecatedAtIso).toBe('2026-07-01T00:00:00.000Z');
  });

  it('accepts an explicit UTC offset', () => {
    const metadata = buildDeprecationMetadata({ deprecatedAt: '2026-07-01T02:00:00+02:00' }, WHERE);
    expect(metadata.deprecatedAtIso).toBe('2026-07-01T00:00:00.000Z');
  });

  it('accepts RFC 3339 lowercase separators when an offset is present', () => {
    const metadata = buildDeprecationMetadata({ deprecatedAt: '2026-07-01t02:00:00+0200' }, WHERE);
    expect(metadata.deprecatedAtIso).toBe('2026-07-01T00:00:00.000Z');
  });

  it('accepts leap days in leap years', () => {
    const metadata = buildDeprecationMetadata({ deprecatedAt: '2028-02-29' }, WHERE);
    expect(metadata.deprecatedAtIso).toBe('2028-02-29T00:00:00.000Z');
  });

  it('accepts printable ASCII rel and type values containing spaces', () => {
    const metadata = buildDeprecationMetadata(
      {
        deprecatedAt: '2026-07-01T00:00:00Z',
        links: [{ rel: 'alternate', href: '/v2?q=a%20b', type: 'text/html; charset=utf-8' }],
      },
      WHERE,
    );
    expect(metadata.linkHeader).toBe(
      '</v2?q=a%20b>; rel="alternate"; type="text/html; charset=utf-8"',
    );
  });

  it('accepts a lone "deprecation" relation supplied through links', () => {
    const metadata = buildDeprecationMetadata(
      { deprecatedAt: '2026-07-01T00:00:00Z', links: [{ rel: 'deprecation', href: '/docs' }] },
      WHERE,
    );
    expect(metadata.linkHeader).toBe('</docs>; rel="deprecation"');
  });

  it('names the decorated target in error messages', () => {
    expect(() => buildDeprecationMetadata({ deprecatedAt: 'nope' }, WHERE)).toThrow(
      /OrdersController\.list/,
    );
  });

  it.each(['application/json', 'application/vnd.api+json;version=2', 'text/html ; charset=utf-8'])(
    'accepts the media type %j',
    (type) => {
      const metadata = buildDeprecationMetadata(
        { deprecatedAt: '2026-07-01', links: [{ rel: 'alternate', href: '/v2', type }] },
        WHERE,
      );
      expect(metadata.linkHeader).toBe(`</v2>; rel="alternate"; type="${type}"`);
    },
  );

  it('accepts the last representable second of year 9999', () => {
    const metadata = buildDeprecationMetadata(
      { deprecatedAt: '2026-07-01', sunsetAt: '9999-12-31T23:59:59Z' },
      WHERE,
    );
    expect(metadata.sunsetHeader).toBe('Fri, 31 Dec 9999 23:59:59 GMT');
  });

  // A misspelled sunsetAt would otherwise leave the sunset date unannounced.
  it('rejects unknown options, naming them and the accepted ones', () => {
    const options = { deprecatedAt: '2026-07-01T00:00:00Z', sunsetsAt: '2027-01-01', nte: 'x' };
    expect(() => buildDeprecationMetadata(options, 'OrdersController.list')).toThrow(
      /OrdersController\.list: unknown options "sunsetsAt", "nte"\. Accepted options: "deprecatedAt", "sunsetAt", "link", "successor", "links", "note"\./,
    );
  });

  it('rejects unknown options in a links entry', () => {
    const entry = { rel: 'alternate', href: '/v2', tpye: 'text/html' };
    expect(() =>
      buildDeprecationMetadata({ deprecatedAt: '2026-07-01T00:00:00Z', links: [entry] }, 'T'),
    ).toThrow(
      /T: "links\[0\]" has unknown option "tpye"\. Accepted options: "rel", "href", "type"\./,
    );
  });

  // new URL() repairs each of these to an absolute URL, but they are sent as
  // written, and clients resolve them differently ("http:/v2/orders" names host "v2").
  it.each([
    'http:foo',
    'http:/v2/orders',
    'https:/x.example',
    'HTTPS:/x.example',
    'https:///x.example',
  ])('rejects %s, whose scheme is not followed by "//" and a host', (href) => {
    const deprecatedAt = '2026-07-01T00:00:00Z';
    const expected = 'must start with "http://" or "https://" followed by a host';
    expect(() => buildDeprecationMetadata({ deprecatedAt, link: href }, 'T')).toThrow(
      `"link" ${expected}`,
    );
    expect(() => buildDeprecationMetadata({ deprecatedAt, successor: href }, 'T')).toThrow(
      `"successor" ${expected}`,
    );
    expect(() =>
      buildDeprecationMetadata({ deprecatedAt, links: [{ rel: 'alternate', href }] }, 'T'),
    ).toThrow(`"links[0].href" ${expected}`);
  });

  it('accepts http and https URLs in every link option', () => {
    const metadata = buildDeprecationMetadata(
      {
        deprecatedAt: '2026-07-01',
        link: 'http://docs.example.com/d',
        successor: 'https://api.example.com/v2',
        links: [{ rel: 'alternate', href: 'HTTPS://api.example.com/v3' }],
      },
      WHERE,
    );
    expect(metadata.linkHeader).toBe(
      '<http://docs.example.com/d>; rel="deprecation", <https://api.example.com/v2>; rel="successor-version", <HTTPS://api.example.com/v3>; rel="alternate"',
    );
  });

  it('normalizes the spacing of a rel list without changing its case', () => {
    const metadata = buildDeprecationMetadata(
      { deprecatedAt: '2026-07-01', links: [{ rel: '  alternate   Help ', href: '/v2' }] },
      WHERE,
    );
    expect(metadata.linkHeader).toBe('</v2>; rel="alternate Help"');
  });

  it('emits the same links[] values it validated, even from an accessor', () => {
    // A getter that is undefined on its first read used to skip validation
    // entirely and then emit its second read.
    let reads = 0;
    const entry = {
      rel: 'help',
      href: '/x',
      get type() {
        return reads++ === 0 ? undefined : 'a\r\nX-Injected: 1';
      },
    };
    const metadata = buildDeprecationMetadata(
      { deprecatedAt: '2026-07-01', links: [entry] },
      WHERE,
    );
    expect(metadata.linkHeader).toBe('</x>; rel="help"');
  });

  it('reads each option and links[] field exactly once', () => {
    const reads: Record<string, number> = {};
    const counted = <T extends object>(target: T, prefix: string): T =>
      new Proxy(target, {
        get(object, key, receiver) {
          if (typeof key === 'string') reads[prefix + key] = (reads[prefix + key] ?? 0) + 1;
          return Reflect.get(object, key, receiver);
        },
      });
    buildDeprecationMetadata(
      counted(
        {
          deprecatedAt: '2026-07-01',
          sunsetAt: '2027-01-01',
          link: '/docs',
          successor: '/v2',
          note: 'n',
          links: [counted({ rel: 'alternate', href: '/v3', type: 'text/html' }, 'links[0].')],
        },
        '',
      ),
      WHERE,
    );
    expect(reads).toEqual({
      deprecatedAt: 1,
      sunsetAt: 1,
      link: 1,
      successor: 1,
      note: 1,
      links: 1,
      'links[0].rel': 1,
      'links[0].href': 1,
      'links[0].type': 1,
    });
  });

  it('truncates fractional seconds so headers, ISO values, and epoch agree', () => {
    const metadata = buildDeprecationMetadata(
      { deprecatedAt: '2026-07-01T00:00:00.900Z', sunsetAt: '2027-01-01T00:00:00.900Z' },
      WHERE,
    );
    expect(metadata.deprecationHeader).toBe('@1782864000');
    expect(metadata.deprecatedAtIso).toBe('2026-07-01T00:00:00.000Z');
    expect(metadata.sunsetHeader).toBe('Fri, 01 Jan 2027 00:00:00 GMT');
    expect(metadata.sunsetAtIso).toBe('2027-01-01T00:00:00.000Z');
    expect(metadata.sunsetEpochMs).toBe(Date.parse('2027-01-01T00:00:00Z'));
  });
});
