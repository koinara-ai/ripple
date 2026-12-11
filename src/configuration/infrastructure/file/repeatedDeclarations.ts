import { isSameFile } from '@/configuration/domain/services/sameFile';
import type { SchemaViolation } from '@/configuration/infrastructure/file/schemaViolations';
import type { Maybe } from '@/shared/domain/Maybe';

// An agent of the file as far as the uniqueness rule needs it: its name and its resolved harness
// configuration, wherever the file gives them as text.
export type Declaration = {
  readonly name: Maybe<string>;
  readonly harnessConfiguration: Maybe<string>;
};

type Repeat = { index: number; firstIndex: number; value: string };

const repeatsOf = (
  values: readonly Maybe<string>[],
  isSame: (first: string, second: string) => boolean,
): Repeat[] =>
  values.flatMap((candidate, index) =>
    candidate.fold<Repeat[]>(
      () => [],
      (value) => {
        const firstIndex = values.findIndex((other) =>
          other.fold(
            () => false,
            (otherValue) => isSame(otherValue, value),
          ),
        );
        return firstIndex === index ? [] : [{ index, firstIndex, value }];
      },
    ),
  );

const isSameName = (first: string, second: string) => first === second;

// A name is one agent (ADR 0001), and a harness configuration holds one `ripple` server, so each
// may be declared once (ADR 0024). Paths are compared as the plan compares real files, ignoring
// case and Unicode composition. A repeat points at the agent that declared it first.
export const findRepeatedDeclarations = (
  declarations: readonly Declaration[],
): SchemaViolation[] => [
  ...repeatsOf(
    declarations.map((declaration) => declaration.name),
    isSameName,
  ).map(({ index, firstIndex, value }) => ({
    path: ['agent', index, 'name'],
    message: `agent[${index}].name "${value}" is already the name of agent[${firstIndex}].`,
  })),
  ...repeatsOf(
    declarations.map((declaration) => declaration.harnessConfiguration),
    isSameFile,
  ).map(({ index, firstIndex }) => ({
    path: ['agent', index, 'mcp_config'],
    message: `agent[${index}].mcp_config is already the harness configuration of agent[${firstIndex}].`,
  })),
];
