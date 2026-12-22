# Contributing to @camcima/nestjs-deprecation

Thanks for your interest in contributing! This document covers the basics.

## Prerequisites

- Node.js 22 or 24 for development, tests and builds; CI covers both
- Node.js 24 to cut a release
- pnpm (the version is pinned by `packageManager`; use [Corepack](https://nodejs.org/api/corepack.html) or `npm i -g pnpm`)
- On Windows, use [WSL](https://learn.microsoft.com/windows/wsl/): the release scripts spawn
  `pnpm` and `npm` without a shell, and the git hooks run multi-line `sh` commands

## Setup

```bash
git clone https://github.com/camcima/nestjs-deprecation.git
cd nestjs-deprecation
pnpm install
```

`pnpm install` also installs the git hooks (`prepare` runs `lefthook install`).

## Development workflow

```bash
pnpm test              # run the tests
pnpm run test:watch    # watch mode
pnpm run lint          # type check, then oxlint
pnpm run format        # format with oxfmt
pnpm run format:check  # check formatting without writing
pnpm run test:coverage # tests with coverage (Vitest thresholds apply)
pnpm run build         # build
pnpm run test:pack     # pack the library and boot an app from the tarball (see below)
pnpm run verify:pack   # pack the tarballs and check them as a consumer would
```

CI and the release tooling rely on these scripts plus `test:coverage`, `release`, `release:tag`
and `prepare`; [RELEASING.md](./RELEASING.md#package-setup) lists all of them and the
devDependencies they need.

## Git hooks

[Lefthook](https://github.com/evilmartians/lefthook) runs these checks:

- **pre-commit** (in parallel): `oxlint --deny-warnings` and `oxfmt --check` on staged files, plus
  `gitleaks git --pre-commit --staged --redact` when [gitleaks](https://github.com/gitleaks/gitleaks) is installed
- **commit-msg**: commitlint validates the message against Conventional Commits
- **pre-push**: gitleaks over the commits being pushed (`@{u}..HEAD`, or `origin/main..HEAD` on a
  branch with no upstream), when installed

Install gitleaks if you can; CI scanning does not replace catching a secret before it is pushed.

## Lint and format

[oxlint](https://oxc.rs/docs/guide/usage/linter) lints with the shared rule set in
`.oxlint/standard.json`, including type-aware rules, and
[oxfmt](https://oxc.rs/docs/guide/usage/formatter) formats in the shared style from
`.oxfmtrc.json`. Both files are copied from the camcima library standard, so change neither here.
Repo-specific lint settings go in `.oxlintrc.json`: turn a rule off only as narrowly as possible,
with the reason in a comment. Format ignores go in `.prettierignore`.

## Conventional Commits

Commit messages and **pull request titles** must follow
[Conventional Commits](https://www.conventionalcommits.org/). Pull requests are squash-merged and
the squash title is what feeds `CHANGELOG.md`, so the `pr-title` check enforces it.

```
<type>[optional scope]: <description>

[optional body]

[optional footer(s)]
```

Common types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `build`, `ci`, `perf`.
`feat`, `fix`, `perf`, `revert`, `docs` and `refactor` appear in the changelog; the rest are hidden.
Type the title for what the change contains: a `fix:` that also adds public API undersells the release.

## Making changes

1. Create a feature branch from `main`.
2. Make your changes, with tests for any new or changed behavior.
3. Make sure `pnpm test`, `pnpm run lint` and `pnpm run format:check` pass.
4. Update the documentation if the public API changes.
5. Open a pull request. CI must pass (`ci-ok` is the required check, plus `pr-title`).

## Compatibility checks

The library supports NestJS 10, 11 and 12 (and `@nestjs/swagger` 7, 8, 11 and 12), while the
development baseline is Nest 12. Two CI jobs cover the older lines, and you can run both locally:

- **Pack smoke (`pack-compat`).** `NEST_MAJOR=10 pnpm run test:pack` (default `12`) packs the
  tarball, installs it into a throwaway project next to a real Nest release and boots an app twice,
  through `require()` and through `import`. This catches packaging mistakes, peer ranges that
  reject a Nest major and CommonJS/ESM interop problems that the source-importing test suite
  cannot see (this package is CommonJS and Nest 12 is ESM-only).
- **Peer floors (`peer-compat`).** CI installs the lowest supported `@nestjs/*` and
  `@nestjs/swagger` releases over the dev baseline (`pnpm add -D @nestjs/common@10.0.0 ...`) and
  runs `pnpm test`. Do this on a throwaway branch and do not commit the result.

## Dependencies

- pnpm refuses packages published less than 7 days ago (`minimumReleaseAge`); Dependabot waits
  the same 7 days before opening a PR.
- Install scripts are denied by default. Allowing one means an `allowBuilds` entry in
  `pnpm-workspace.yaml` with a reason.
- Security advisories are scanned by OSV-Scanner and the scan blocks CI. Ignoring one needs a
  per-advisory `[[IgnoredVulns]]` entry in `osv-scanner.toml` with an `ignoreUntil` date at most
  90 days out and a reason.

## Releasing

Maintainers: see [RELEASING.md](./RELEASING.md). Releases are published by CI; nothing is
published from a laptop.

## License

By contributing, you agree that your contributions will be licensed under the project's license.
