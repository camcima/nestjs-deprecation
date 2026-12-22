# Changelog

## [2.1.0](https://github.com/camcima/nestjs-deprecation/compare/v2.0.2...v2.1.0) (2026-12-22)

### Features

* pass the `ExecutionContext` to `onDeprecatedCall`, so a listener can tell who is calling ([#34](https://github.com/camcima/nestjs-deprecation/issues/34)) ([055e157](https://github.com/camcima/nestjs-deprecation/commit/055e1579c5c2210078d5a1f8a9cc62d35e962b8c))
* **otel:** accept custom `attributes` in `createOtelDeprecationListener` ([#34](https://github.com/camcima/nestjs-deprecation/issues/34)) ([055e157](https://github.com/camcima/nestjs-deprecation/commit/055e1579c5c2210078d5a1f8a9cc62d35e962b8c))
* export `getDeprecationMetadata()`, for example to enforce a sunset from a guard ([#34](https://github.com/camcima/nestjs-deprecation/issues/34)) ([055e157](https://github.com/camcima/nestjs-deprecation/commit/055e1579c5c2210078d5a1f8a9cc62d35e962b8c))

### Bug Fixes

* **swagger:** only mark operations that belong to the deprecated handler, and keep deprecation headers out of responses shared with live endpoints ([#34](https://github.com/camcima/nestjs-deprecation/issues/34)) ([055e157](https://github.com/camcima/nestjs-deprecation/commit/055e1579c5c2210078d5a1f8a9cc62d35e962b8c))
* **interceptor:** send the headers on Fastify `@Sse()` routes (needs Nest 11.1.20 or later) ([#34](https://github.com/camcima/nestjs-deprecation/issues/34)) ([055e157](https://github.com/camcima/nestjs-deprecation/commit/055e1579c5c2210078d5a1f8a9cc62d35e962b8c))
* **interceptor:** rate limit repeated warnings per distinct message ([#34](https://github.com/camcima/nestjs-deprecation/issues/34)) ([055e157](https://github.com/camcima/nestjs-deprecation/commit/055e1579c5c2210078d5a1f8a9cc62d35e962b8c))
* declare `rxjs` as a peer dependency and keep JSDoc in the published typings ([#34](https://github.com/camcima/nestjs-deprecation/issues/34)) ([055e157](https://github.com/camcima/nestjs-deprecation/commit/055e1579c5c2210078d5a1f8a9cc62d35e962b8c))

### Upgrade note

When handlers with differing deprecations share one OpenAPI operation, as with header versioning, that operation is now skipped with a warning instead of being marked deprecated. Use the `filter` option to choose which version to document.

## [2.0.2](https://github.com/camcima/nestjs-deprecation/compare/v2.0.1...v2.0.2) (2026-12-04)

### Bug Fixes

* stop subclasses from inheriting class-level @Deprecated() ([#26](https://github.com/camcima/nestjs-deprecation/issues/26)) ([6f4f157](https://github.com/camcima/nestjs-deprecation/commit/6f4f15795e09803ce0ec25d0a02e309e6a47b0a5))

## [2.0.1](https://github.com/camcima/nestjs-deprecation/compare/v2.0.0...v2.0.1) (2026-12-04)

### Bug Fixes

* **otel:** retry rebinding when a new meter provider fails to create the counter ([#25](https://github.com/camcima/nestjs-deprecation/issues/25)) ([fdc1961](https://github.com/camcima/nestjs-deprecation/commit/fdc19614c2a7ffb30886b7c1064c4a499c565ddf))
* **swagger:** match root routes under a global prefix and legacy route syntax ([#25](https://github.com/camcima/nestjs-deprecation/issues/25)) ([256fbb8](https://github.com/camcima/nestjs-deprecation/commit/256fbb85d3a349d40e47cb89f4767466ac1c0e14))

## [2.0.0](https://github.com/camcima/nestjs-deprecation/compare/v1.2.1...v2.0.0) (2026-12-03)

### ⚠ BREAKING CHANGES

* **metadata:** links[].rel containing "," or ";", a links[].type that is
  not a media type, and a media-type parameter named after a link parameter
  now throw at boot.
* Node.js 20 is no longer supported; the minimum is now Node.js 22.
* **metadata:** options that used to be accepted now throw at boot: a
  non-http(s) URL in link/successor/links[].href, <, > or a backtick in
  links[].rel/type or a backtick in an href, a links[].rel duplicating
  "deprecation"/"successor-version" in a different case or inside a list,
  a whitespace-only rel, and dates after 9999-12-31.

### Features

* drop Node.js 20 support ([#13](https://github.com/camcima/nestjs-deprecation/issues/13)) ([0b4ad49](https://github.com/camcima/nestjs-deprecation/commit/0b4ad49ebdd0cfcb2244114448122e893273ce6a))

### Bug Fixes

* **interceptor:** never let error reporting break the request or the process ([#20](https://github.com/camcima/nestjs-deprecation/issues/20)) ([18224ac](https://github.com/camcima/nestjs-deprecation/commit/18224ac5ada863d122d8906c8355bab8e6244a78))
* **metadata:** stop rel and type from smuggling link parameters ([#21](https://github.com/camcima/nestjs-deprecation/issues/21)) ([6f33259](https://github.com/camcima/nestjs-deprecation/commit/6f33259f92f18b33b9f59d72c3d4095a7895ddb0))
* **metadata:** tighten @Deprecated() option validation ([#21](https://github.com/camcima/nestjs-deprecation/issues/21)) ([93ae1ac](https://github.com/camcima/nestjs-deprecation/commit/93ae1ac1cb22adcb8ad4bc5700ecd3a874fb8d66))
* **module:** reject ambiguous or missing forRootAsync options ([#22](https://github.com/camcima/nestjs-deprecation/issues/22)) ([69ce5f2](https://github.com/camcima/nestjs-deprecation/commit/69ce5f2bc99d68fb046fbccc1ced17940408aa70))
* **module:** reject forRootAsync options that resolve to undefined ([#20](https://github.com/camcima/nestjs-deprecation/issues/20)) ([6ae4490](https://github.com/camcima/nestjs-deprecation/commit/6ae449080e9df8d5fc73e2f1f791dd2de2b354e8))
* **otel:** report unknown HTTP methods as _OTHER ([#22](https://github.com/camcima/nestjs-deprecation/issues/22)) ([6c43424](https://github.com/camcima/nestjs-deprecation/commit/6c434247e132051553ff06675d8e8c4003c90290))
* **swagger:** annotate operations whose description already contains the generated block ([#22](https://github.com/camcima/nestjs-deprecation/issues/22)) ([97ff901](https://github.com/camcima/nestjs-deprecation/commit/97ff90140c806ada1a46223832268733db87be49))

## [1.2.1](https://github.com/camcima/nestjs-deprecation/compare/v1.2.0...v1.2.1) (2026-09-27)

### Bug Fixes

* reject non-ASCII link values and non-ISO dates at decoration time ([#8](https://github.com/camcima/nestjs-deprecation/issues/8)) ([82f222d](https://github.com/camcima/nestjs-deprecation/commit/82f222d1fc466f9f1d65404ef59d93f5563b17d0))
* **swagger:** resolve URI-versioned and RouterModule paths exactly ([#9](https://github.com/camcima/nestjs-deprecation/issues/9)) ([41a1ac9](https://github.com/camcima/nestjs-deprecation/commit/41a1ac9dc42be71915e6de92134bd3c820793b0a))

## [1.2.0](https://github.com/camcima/nestjs-deprecation/compare/v1.1.0...v1.2.0) (2026-09-18)

### Features

* support NestJS 12 ([#7](https://github.com/camcima/nestjs-deprecation/issues/7)) ([9306247](https://github.com/camcima/nestjs-deprecation/commit/93062477d08cd803feb1c790850a5533bf49f565))

## [1.1.0](https://github.com/camcima/nestjs-deprecation/compare/v1.0.0...v1.1.0) (2026-08-28)

### Features

* **swagger:** emit x-sunset extension for breaking-change detection ([#6](https://github.com/camcima/nestjs-deprecation/issues/6)) ([a5a461a](https://github.com/camcima/nestjs-deprecation/commit/a5a461a0da1c73eb7cd554e710311d6aa0e5c0f2))

## [1.0.0](https://github.com/camcima/nestjs-deprecation/compare/v0.2.0...v1.0.0) (2026-08-19)

### Bug Fixes

* resolve second-round architecture review findings ([#4](https://github.com/camcima/nestjs-deprecation/issues/4)) ([318f672](https://github.com/camcima/nestjs-deprecation/commit/318f672f0e0bd4f584b68f4dd85c9eb0ee5bbadb))

## [0.2.0](https://github.com/camcima/nestjs-deprecation/compare/v0.1.0...v0.2.0) (2026-07-10)

### ⚠ BREAKING CHANGES

* applyDeprecationDocs now takes (document, app, options?)
and returns the document; call it on the result of createDocument().

### Features

* make applyDeprecationDocs a pure per-document transform ([88b8daa](https://github.com/camcima/nestjs-deprecation/commit/88b8daaaf5f729e178c6d2c0c981171765a090fe))

### Bug Fixes

* contain rejected async onDeprecatedCall listeners and widen the listener type ([4f8f910](https://github.com/camcima/nestjs-deprecation/commit/4f8f91012ed90f5f29430cf1530337872f9d2854))
* drop raw-URL telemetry route fallback in favor of "unknown" ([848e9f1](https://github.com/camcima/nestjs-deprecation/commit/848e9f17fe449ad71dd0e7dd97b8584dc2cdd8cd))
* make duplicate DeprecationModule registration idempotent ([7426611](https://github.com/camcima/nestjs-deprecation/commit/74266116fe81269e582cc550e517590375358190))
* reject array module options and non-object links entries at boot ([582eb7c](https://github.com/camcima/nestjs-deprecation/commit/582eb7cd98393db3105cd1e31986c0c88755f940))
* reject Link-grammar-breaking characters and non-string options at decoration time ([5224a94](https://github.com/camcima/nestjs-deprecation/commit/5224a9430e558ba35f2003a2e57ce078d5ad741d))
* truncate deprecation dates to whole seconds so all representations agree ([1d136a4](https://github.com/camcima/nestjs-deprecation/commit/1d136a465119cfa8d255a28437c91346263ed80b))
* validate module options at boot instead of failing open per request ([f022bfc](https://github.com/camcima/nestjs-deprecation/commit/f022bfc8ce58b56970e2a73103c05363605fbec0))

## 0.1.0 (2026-07-09)
