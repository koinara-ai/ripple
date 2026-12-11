# Bun is the whole toolchain, guarded by Biome and strict TypeScript

Ripple already needs Bun to run its tests, because the store imports `bun:sqlite`, and to build its binary (ADR 0003). So Bun is also its package manager, script runner and test runner, at the one version in `.bun-version` for development, CI and releases. Two guardrails fail the build instead of leaving rules to review: Biome formats and lints, and the TypeScript checker runs in its strictest useful configuration. A rule that a tool can check lives in that tool's configuration.

- **Packages.** `bun install`, a text `bun.lock`, exact versions (`install.exact` in `bunfig.toml`), and `--frozen-lockfile` in CI. The docs site in `website/` stays an independent package with its own lockfile, not a workspace member, so Astro's dependencies never enter the product's installs, CI or release builds.
- **Tests.** `bun test`, with `describe`, `it` and `expect` imported from `bun:test`. Tests live only under `src/` (`[test] root`) and run in random order (`[test] randomize`), so a test that depends on another one fails and prints the seed that reproduces it. Doubles are `mock()` and `spyOn()` on application ports; replacing a whole module with `mock.module()` is never used.
- **Typecheck.** TypeScript 7 (`tsc`, the native compiler), with `noEmit` and `strict`, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUncheckedSideEffectImports`, `verbatimModuleSyntax`, `isolatedModules`, `allowUnreachableCode: false` and `allowUnusedLabels: false`.
- **Lint and format.** Biome 2 at an exact version, over the TypeScript and JSON of the repository except `website/` and Markdown. Every chosen rule is an error, and Biome runs with `--error-on-warnings`. It refuses `any`, non-null assertions, default exports, enums, namespaces, CommonJS, barrel files and `export *`, unused imports, variables, parameters and private members (a `_` prefix marks a parameter unused on purpose), type-only imports without `import type`, floating and misused promises, import cycles, focused and skipped tests, `@ts-ignore`, cognitive complexity above 15, constants in `CONSTANT_CASE`, members prefixed with `_`, and source files named neither after the class they export nor in camelCase.
- **Dependency rule.** (ADR 0021 replaces "relative paths" below with `./` and the `@/` alias.) Biome checks the direction of the hexagonal layers by import path. A file under `src/<module>/domain/` imports only relative paths, and none into `application/` or `infrastructure/`. A file under `src/<module>/application/` imports only relative paths, none into `infrastructure/` and none of a `*UseCase`. Neither layer imports a package, `bun:*` or `node:*`, or uses the `Bun`, `process` or `Buffer` globals. Barrel files are refused, so every import path names the layer it reaches.
- **Validate.** `bun run validate` runs Biome, then `tsc`, then `bun test`. CI runs it on every pull request and every push to `main`, and then compiles the binary for its own platform and runs `ripple --version`. A pre-commit hook runs the fast part: Biome on the staged files, then `tsc`. A pre-push hook runs `validate`. The hooks are shell scripts in `.githooks/`, which the `prepare` script sets as `core.hooksPath` when `bun install` runs.

## Considered Options

- **pnpm as package manager and script runner:** it needs Node beside Bun on every machine and runner, for workspace features that Ripple does not use.
- **Vitest:** it runs tests on Node through Vite, where `bun:sqlite` does not load.
- **ESLint with typescript-eslint, plus Prettier:** its type-aware promise rules and its boundary plugins are more mature, but it is three tools that run on Node. Biome's own type inference catches floating promises in Ripple's code, and its `noRestrictedImports` patterns express the dependency rule.
- **dependency-cruiser or eslint-plugin-boundaries for the dependency rule:** a further tool for what one Biome override per layer already does.
- **Biome over Markdown and `website/`:** Biome 2.6.10's Markdown formatter moves nested frontmatter keys to the top level, which would turn the skill's `metadata.version` (ADR 0007) into a top-level `version`. Astro needs a default-exported configuration and PascalCase component keys, and Biome reads the imports used by `.astro` templates as unused. The site has its own build in CI, which fails on any broken link.
- **`noPropertyAccessFromIndexSignature`:** it requires `env['NAME']`, and Biome's `useLiteralKeys` rewrites that to `env.NAME`.
- **`erasableSyntaxOnly`:** it also forbids constructor parameter properties, which the domain's value objects use. Biome's `noEnum` refuses enums instead.
- **`noUnusedLocals` and `noUnusedParameters` in `tsconfig.json`:** Biome already reports unused code and can remove it, so the compiler does not report it twice.
- **husky, lefthook or simple-git-hooks:** a dependency for what two shell scripts and `core.hooksPath` already do.

## Consequences

- Development needs only Bun at the version in `.bun-version`. Node is never required.
- Biome sees import paths, not intent. An infrastructure file that imports another module's use case, or that uses a domain repository for more than implementing it, still has to be caught in review.
- Biome's promise rules are still in its nursery and may change on an upgrade. The exact version makes every upgrade an explicit change.
- Relaxing a guardrail is a change to `biome.json` or `tsconfig.json`, reviewed like code.
