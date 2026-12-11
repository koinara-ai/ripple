import type { LoadOptions } from './options';
import type { AgentPlan, Era } from './protocol';

// Who the agents of a run are: their names, their protocol eras, and what each one does.

export type RunSettings = {
  options: LoadOptions;
  label: string;
  agents: number;
  bodySize: number;
};

export const agentNames = (prefix: string, total: number) =>
  Array.from({ length: total }, (_, index) => `${prefix}-${index + 1}`);

// Spreads the 2025-era agents evenly: agent `index` is legacy when it completes another share.
export const eraOf = (index: number, legacyShare: number): Era =>
  Math.floor((index + 1) * legacyShare) > Math.floor(index * legacyShare) ? 'legacy' : 'modern';

export const basePlan = (
  settings: RunSettings,
  name: string,
  token: string,
  index: number,
): AgentPlan => ({
  name,
  token,
  era: eraOf(index, settings.options.legacyShare),
  listen: settings.options.listen,
  sessions: settings.options.sessions,
  waitTimeout: settings.options.waitTimeout,
  rate: 0,
  targets: [],
  kinds: ['note'],
  bodySize: settings.bodySize,
  answerQuestions: false,
  resultForNotes: false,
  readShare: 0,
  waitDelaySeconds: 0,
});

export const randomPeers = (names: string[], self: string, total: number) => {
  const others = names.filter((name) => name !== self);
  for (let index = others.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [others[index], others[swap]] = [others[swap] ?? '', others[index] ?? ''];
  }
  return others.slice(0, total);
};

// The agents of the client processes that sent no report: their deliveries are unknown, so the
// messages to them stay out of the not-delivered count.
export const agentsOfSilentProcesses = (processes: { agents: string[]; reported: boolean }[]) =>
  new Set(processes.filter((process) => !process.reported).flatMap((process) => process.agents));
