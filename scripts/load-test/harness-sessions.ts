import { join } from 'node:path';
import {
  claudeCode,
  type HeadlessHarness,
  type LaunchPlan,
  openCode,
  type Place,
  sessionEnvironment,
} from '../headless-harnesses';

// The two real sessions of the `harnesses` scenario, built by scripts/headless-harnesses.ts, the
// harnesses of the real run: the same commands, flags and isolated environments, never a copy.
export type SessionSetup = {
  name: string;
  plan: LaunchPlan;
  environment: Record<string, string>;
};

type Setup = {
  url: string;
  tokens: { coordinator: string; builder: string };
  prompts: { coordinator: string; builder: string };
  model: string;
  // The operator's OpenCode login (openCodeLoginIn), linked into the session's own data folder.
  login: string;
  place: Place;
  parent: Record<string, string | undefined>;
};

const setupOf = (
  harness: HeadlessHarness,
  name: 'coordinator' | 'builder',
  setup: Setup,
): SessionSetup => ({
  name,
  plan: harness.plan({
    ...setup.place,
    url: setup.url,
    token: setup.tokens[name],
    agent: name,
    prompt: setup.prompts[name],
  }),
  environment: sessionEnvironment(setup.parent, setup.place, harness.environment(setup.place)),
});

export const harnessSessions = (setup: Setup) => ({
  builder: setupOf(openCode({ model: setup.model, login: setup.login }), 'builder', setup),
  coordinator: setupOf(claudeCode(['mcp__ripple', 'Skill']), 'coordinator', setup),
});

// Outside the checkout, so no harness walks up into the repository or its AGENTS.md: the caller
// makes a folder of the operating system's temporary directory.
export const placeOf = (workspace: string, folder: string): Place => ({
  workspace,
  runDirectory: folder,
  configuration: join(folder, 'harness-config'),
});
