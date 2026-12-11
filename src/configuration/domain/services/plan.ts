import { isSameFile } from '@/configuration/domain/services/sameFile';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { HarnessConfigurationState } from '@/configuration/domain/value-objects/HarnessConfigurationState';
import type { Plan } from '@/configuration/domain/value-objects/Plan';
import type { Problem } from '@/configuration/domain/value-objects/Problem';
import type { RegisteredAgent } from '@/configuration/domain/value-objects/RegisteredAgent';
import type { Step } from '@/configuration/domain/value-objects/Step';
import { Maybe } from '@/shared/domain/Maybe';

// The plan of an apply (ADR 0024): what it takes to bring the daemon's agents, their harness
// configurations and the skill copies in line with the configuration file.

export type Situation = {
  readonly agents: readonly {
    readonly agent: DeclaredAgent;
    readonly configuration: HarnessConfigurationState;
  }[];
  readonly registered: readonly RegisteredAgent[];
  readonly skillCopies: readonly { readonly folder: string; readonly current: boolean }[];
  readonly rotations: readonly string[];
};

type AgentSituation = Situation['agents'][number];

type Outcome = { steps: Step[]; problems: Problem[] };

const stepOnly = (step: Step): Outcome => ({ steps: [step], problems: [] });

const problemOnly = (problem: Problem): Outcome => ({ steps: [], problems: [problem] });

const realPathOf = ({ configuration }: AgentSituation): Maybe<string> =>
  configuration.kind === 'readable' ? Maybe.some(configuration.realPath) : Maybe.none();

// A harness configuration holds one `ripple` entry, so two agents whose paths lead to one real
// file, through a link, would overwrite each other's token: the later one is refused.
const sharedConfigurationOf = (
  entry: AgentSituation,
  earlier: readonly AgentSituation[],
): Problem[] => {
  return realPathOf(entry).fold<Problem[]>(
    () => [],
    (realPath) =>
      earlier
        .filter((other) =>
          realPathOf(other).fold(
            () => false,
            (path) => isSameFile(path, realPath),
          ),
        )
        .slice(0, 1)
        .map((other) => ({
          kind: 'sharedConfiguration',
          agent: entry.agent,
          sharedWith: other.agent,
          realPath,
        })),
  );
};

const outcomeOf = (entry: AgentSituation, index: number, situation: Situation): Outcome => {
  const shared = sharedConfigurationOf(entry, situation.agents.slice(0, index));
  if (shared.length > 0) {
    return { steps: [], problems: shared };
  }
  const outcome = changesOf(entry, situation);
  // A step that writes the configuration into a folder its user cannot write would fail after
  // the daemon issued a token, losing it: refused before any change.
  const { agent, configuration } = entry;
  return configuration.kind === 'readable' && !configuration.writable && outcome.steps.length > 0
    ? { steps: [], problems: [...outcome.problems, { kind: 'unwritable', agent }] }
    : outcome;
};

const changesOf = ({ agent, configuration }: AgentSituation, situation: Situation): Outcome => {
  if (configuration.kind === 'unreadable') {
    return problemOnly({ kind: 'unreadable', agent, reason: configuration.reason });
  }
  const status = situation.registered.find(({ name }) => name === agent.name)?.status;
  if (status === undefined) {
    return stepOnly({ kind: 'register', agent });
  }
  if (status === 'removed') {
    return problemOnly({ kind: 'removed', agent });
  }
  if (situation.rotations.includes(agent.name)) {
    return stepOnly({ kind: 'rotate', agent });
  }
  if (configuration.token.isNone()) {
    return problemOnly({ kind: 'tokenLost', agent });
  }
  const nothingToDo: Outcome = { steps: [], problems: [] };
  return configuration.current ? nothingToDo : stepOnly({ kind: 'rewrite', agent });
};

const declaredNamesOf = (situation: Situation) => situation.agents.map(({ agent }) => agent.name);

const undeclaredRotationsOf = (situation: Situation): Problem[] =>
  situation.rotations
    .filter((name) => !declaredNamesOf(situation).includes(name))
    .map((name) => ({ kind: 'rotationUndeclared', name }));

const driftOf = (situation: Situation): string[] =>
  situation.registered
    .filter(({ status }) => status === 'active')
    .filter(({ name }) => !declaredNamesOf(situation).includes(name))
    .map(({ name }) => name);

const installsOf = (situation: Situation): Step[] =>
  situation.skillCopies
    .filter((copy) => !copy.current)
    .map((copy) => ({ kind: 'install', folder: copy.folder }));

// Agents in declaration order, then skill copies: an agent's configuration is written right after
// its registration.
export const planChanges = (situation: Situation): Plan => {
  const outcomes = situation.agents.map((agent, index) => outcomeOf(agent, index, situation));
  return {
    steps: [...outcomes.flatMap(({ steps }) => steps), ...installsOf(situation)],
    drift: driftOf(situation),
    problems: [
      ...outcomes.flatMap(({ problems }) => problems),
      ...undeclaredRotationsOf(situation),
    ],
  };
};

// With --prune, the drift is removed, after every other step (ADR 0024).
export const withDriftRemoved = (plan: Plan): Plan => ({
  ...plan,
  steps: [...plan.steps, ...plan.drift.map((name): Step => ({ kind: 'remove', name }))],
  drift: [],
});
