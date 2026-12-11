# Imports across folders use the `@/` alias for `src`

An import that leaves its own folder inside `src/` names its target from `src/`: `@/messaging/domain/entities/Agent`, never `../../domain/entities/Agent`. A path from `src/` reads the same in every file, survives a file move, and names the module and the layer it reaches, which the dependency rule of ADR 0010 checks.

- **The alias.** `tsconfig.json` maps `@/*` to `./src/*`. Bun follows `paths` when it runs, tests and compiles with `bun build --compile`, and TypeScript 7 follows it when it checks. Nothing else is configured.
- **What stays relative.** A file in the same folder or below it (`./Agent`, `./cli/runCli`). A file outside `src/`: `package.json`, for the version, and the embedded `skills/ripple/SKILL.md` (ADR 0007).
- **The dependency rule, by alias.** Biome's `noRestrictedImports`:
  - a file under `src/<module>/domain/` imports `./…` and `@/<module>/domain/…` only;
  - a file under `src/<module>/application/` imports `./…`, `@/<module>/domain/…` and `@/<module>/application/…`, never a `*UseCase`;
  - everywhere else in `src/`, `../` is refused unless it reaches `package.json` or the skill.
  As before, the domain and application layers import no package, `bun:*` or `node:*`.

## Considered Options

- **Subpath imports** (`"imports": { "#src/*": "./src/*" }` in `package.json`): the standard mechanism, which Node, Bun and TypeScript all read without a tsconfig. It works as well here. The `@` prefix was what the project asked for, and Bun is the only runtime that ever loads this code (ADR 0003).
- **One alias per module** (`@messaging/*`, `@shared/*`): such paths look like npm scopes, and a later dependency could own one. `@/` with a slash cannot be a scope.
- **Relative paths, as before:** 563 imports climbed up to four levels (`../../../../`), and moving a file broke every path that pointed at it.

## Consequences

- Every import outside a file's own folder changed once, by a codemod. Behaviour did not change: the same 515 tests pass, and the compiled binary prints its version and embeds the same skill.
- A file can move inside its module without touching the imports of the files that use it, as long as the path from `src/` is updated where it is imported. A search for `@/<old path>` finds every importer.
- ADR 0010's dependency rule now reads "imports `./` and the `@/` paths of the same or inner layers" where it said "imports only relative paths".
