import { describe, expect, it } from 'bun:test';
import {
  planChanges,
  type Situation,
  withDriftRemoved,
} from '@/configuration/domain/services/plan';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { HarnessConfigurationState } from '@/configuration/domain/value-objects/HarnessConfigurationState';
import type { Problem } from '@/configuration/domain/value-objects/Problem';
import type { RegisteredAgent } from '@/configuration/domain/value-objects/RegisteredAgent';
import type { Step } from '@/configuration/domain/value-objects/Step';
import { Maybe } from '@/shared/domain/Maybe';

const nothing: Situation = {
  agents: [],
  registered: [],
  skillCopies: [],
  rotations: [],
};

const coordinator: DeclaredAgent = {
  name: 'coordinator',
  harness: 'claude-code',
  harnessConfiguration: '/work/.ripple/coordinator.mcp.json',
};

const missing: HarnessConfigurationState = {
  kind: 'readable',
  token: Maybe.none(),
  current: false,
  writable: true,
  realPath: coordinator.harnessConfiguration,
};

const current: HarnessConfigurationState = {
  kind: 'readable',
  token: Maybe.some('rpl_current'),
  current: true,
  writable: true,
  realPath: coordinator.harnessConfiguration,
};

const outdated: HarnessConfigurationState = {
  kind: 'readable',
  token: Maybe.some('rpl_current'),
  current: false,
  writable: true,
  realPath: coordinator.harnessConfiguration,
};

const active = (name: string): RegisteredAgent => ({ name, status: 'active' });

const removed = (name: string): RegisteredAgent => ({ name, status: 'removed' });

describe('The plan of an apply', () => {
  it('changes nothing when nothing is declared and nothing is registered', () => {
    const situation = nothing;

    const plan = planChanges(situation);

    expect(plan).toEqual({ steps: [], drift: [], problems: [] });
  });

  it('registers a declared agent that the daemon does not know', () => {
    const situation = { ...nothing, agents: [{ agent: coordinator, configuration: missing }] };

    const plan = planChanges(situation);

    expect(plan.steps).toEqual([{ kind: 'register', agent: coordinator }]);
  });

  it('leaves an active agent whose configuration is current', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: current }],
      registered: [active('coordinator')],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({ steps: [], drift: [], problems: [] });
  });

  it('rewrites the configuration of an active agent that holds its token but differs', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: outdated }],
      registered: [active('coordinator')],
    };

    const plan = planChanges(situation);

    expect(plan.steps).toEqual([{ kind: 'rewrite', agent: coordinator }]);
  });

  it('rotates the token of a declared active agent when asked, even when current', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: current }],
      registered: [active('coordinator')],
      rotations: ['coordinator'],
    };

    const plan = planChanges(situation);

    expect(plan.steps).toEqual([{ kind: 'rotate', agent: coordinator }]);
  });

  it('refuses a declared active agent whose configuration holds no token', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: missing }],
      registered: [active('coordinator')],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [],
      drift: [],
      problems: [{ kind: 'tokenLost', agent: coordinator }],
    });
  });

  it('rotates an agent whose configuration lost its token when asked', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: missing }],
      registered: [active('coordinator')],
      rotations: ['coordinator'],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [{ kind: 'rotate', agent: coordinator }],
      drift: [],
      problems: [],
    });
  });

  it('refuses a declared agent that the daemon removed', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: current }],
      registered: [removed('coordinator')],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [],
      drift: [],
      problems: [{ kind: 'removed', agent: coordinator }],
    });
  });

  it('refuses to rotate an agent whose configuration it cannot read', () => {
    const configuration: HarnessConfigurationState = {
      kind: 'unreadable',
      reason: 'it is a folder',
    };
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration }],
      registered: [active('coordinator')],
      rotations: ['coordinator'],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [],
      drift: [],
      problems: [{ kind: 'unreadable', agent: coordinator, reason: 'it is a folder' }],
    });
  });

  it('refuses to rotate a declared agent that the daemon removed', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: current }],
      registered: [removed('coordinator')],
      rotations: ['coordinator'],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [],
      drift: [],
      problems: [{ kind: 'removed', agent: coordinator }],
    });
  });

  it('refuses a rotation of an agent that is not declared', () => {
    const situation = { ...nothing, registered: [active('builder-9')], rotations: ['builder-9'] };

    const plan = planChanges(situation);

    expect(plan.problems).toEqual([{ kind: 'rotationUndeclared', name: 'builder-9' }]);
  });

  it('only registers a declared agent that is rotated before it exists', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: missing }],
      rotations: ['coordinator'],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [{ kind: 'register', agent: coordinator }],
      drift: [],
      problems: [],
    });
  });

  it('refuses an agent whose configuration it cannot read, never writing it', () => {
    const configuration: HarnessConfigurationState = {
      kind: 'unreadable',
      reason: 'it is not a JSON object',
    };
    const situation = { ...nothing, agents: [{ agent: coordinator, configuration }] };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [],
      drift: [],
      problems: [{ kind: 'unreadable', agent: coordinator, reason: 'it is not a JSON object' }],
    });
  });

  it('reports an active agent that is not declared as drift', () => {
    const situation = { ...nothing, registered: [active('stray')] };

    const plan = planChanges(situation);

    expect(plan).toEqual({ steps: [], drift: ['stray'], problems: [] });
  });

  it('ignores a removed agent that is not declared', () => {
    const situation = { ...nothing, registered: [removed('gone')] };

    const plan = planChanges(situation);

    expect(plan).toEqual({ steps: [], drift: [], problems: [] });
  });

  it('installs the skill where its copy is stale', () => {
    const situation = {
      ...nothing,
      skillCopies: [
        { folder: '/home/ada/.agents/skills', current: false },
        { folder: '/home/ada/.claude/skills', current: true },
      ],
    };

    const plan = planChanges(situation);

    expect(plan.steps).toEqual([{ kind: 'install', folder: '/home/ada/.agents/skills' }]);
  });

  it('orders agents in declaration order, then installs', () => {
    const builder = { ...coordinator, name: 'builder-1', harnessConfiguration: '/app/b.json' };
    const situation = {
      agents: [
        { agent: builder, configuration: { ...missing, realPath: '/app/b.json' } },
        { agent: coordinator, configuration: outdated },
      ],
      registered: [active('stray'), active('coordinator')],
      skillCopies: [{ folder: '/home/ada/.agents/skills', current: false }],
      rotations: [],
    };

    const plan = planChanges(situation);

    expect(plan.steps).toEqual([
      { kind: 'register', agent: builder },
      { kind: 'rewrite', agent: coordinator },
      { kind: 'install', folder: '/home/ada/.agents/skills' },
    ]);
  });

  it('refuses to write a configuration in a folder its user cannot write', () => {
    const builder = {
      ...coordinator,
      name: 'builder-1',
      harnessConfiguration: '/app/opencode.json',
    };
    const reviewer = { ...coordinator, name: 'reviewer', harnessConfiguration: '/work/r.json' };
    const readOnly = { writable: false };
    const situation = {
      ...nothing,
      agents: [
        { agent: coordinator, configuration: { ...outdated, ...readOnly } },
        {
          agent: builder,
          configuration: { ...missing, ...readOnly, realPath: '/app/opencode.json' },
        },
        { agent: reviewer, configuration: { ...current, ...readOnly, realPath: '/work/r.json' } },
      ],
      registered: [active('coordinator'), active('reviewer')],
      rotations: ['reviewer'],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [],
      drift: [],
      problems: [
        { kind: 'unwritable', agent: coordinator },
        { kind: 'unwritable', agent: builder },
        { kind: 'unwritable', agent: reviewer },
      ],
    });
  });

  it('refuses two agents whose configurations are one real file', () => {
    const builder = {
      ...coordinator,
      name: 'builder-1',
      harnessConfiguration: '/linked/.mcp.json',
    };
    const reviewer = { ...coordinator, name: 'reviewer', harnessConfiguration: '/work/r.json' };
    const situation = {
      ...nothing,
      agents: [
        { agent: coordinator, configuration: current },
        { agent: reviewer, configuration: { ...missing, realPath: '/work/r.json' } },
        { agent: builder, configuration: missing },
      ],
      registered: [active('coordinator')],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({
      steps: [{ kind: 'register', agent: reviewer }],
      drift: [],
      problems: [
        {
          kind: 'sharedConfiguration',
          agent: builder,
          sharedWith: coordinator,
          realPath: coordinator.harnessConfiguration,
        },
      ],
    });
  });

  it('refuses two agents whose real files differ only in case', () => {
    const builder = { ...coordinator, name: 'builder-1', harnessConfiguration: '/linked/A.json' };
    const situation = {
      ...nothing,
      agents: [
        { agent: coordinator, configuration: { ...missing, realPath: '/real/a.json' } },
        { agent: builder, configuration: { ...missing, realPath: '/real/A.json' } },
      ],
    };

    const plan = planChanges(situation);

    expect(plan.problems).toEqual([
      {
        kind: 'sharedConfiguration',
        agent: builder,
        sharedWith: coordinator,
        realPath: '/real/A.json',
      },
    ]);
  });

  it('refuses two agents whose real files differ only in how an accent is spelled', () => {
    const builder = {
      ...coordinator,
      name: 'builder-1',
      harnessConfiguration: '/work/cafe\u0301.json',
    };
    const situation = {
      ...nothing,
      agents: [
        { agent: coordinator, configuration: { ...missing, realPath: '/work/caf\u00e9.json' } },
        { agent: builder, configuration: { ...missing, realPath: '/work/cafe\u0301.json' } },
      ],
    };

    const plan = planChanges(situation);

    expect(plan.problems).toEqual([
      {
        kind: 'sharedConfiguration',
        agent: builder,
        sharedWith: coordinator,
        realPath: '/work/cafe\u0301.json',
      },
    ]);
  });

  it('names only the first agent when a third shares its real file', () => {
    const builder = { ...coordinator, name: 'builder-1', harnessConfiguration: '/b.json' };
    const reviewer = { ...coordinator, name: 'reviewer', harnessConfiguration: '/r.json' };
    const situation = {
      ...nothing,
      agents: [coordinator, builder, reviewer].map((agent) => ({ agent, configuration: missing })),
    };

    const plan = planChanges(situation);

    expect(plan.problems).toEqual([
      {
        kind: 'sharedConfiguration',
        agent: builder,
        sharedWith: coordinator,
        realPath: coordinator.harnessConfiguration,
      },
      {
        kind: 'sharedConfiguration',
        agent: reviewer,
        sharedWith: coordinator,
        realPath: coordinator.harnessConfiguration,
      },
    ]);
  });

  it('leaves a current configuration in a folder its user cannot write', () => {
    const situation = {
      ...nothing,
      agents: [{ agent: coordinator, configuration: { ...current, writable: false } }],
      registered: [active('coordinator')],
    };

    const plan = planChanges(situation);

    expect(plan).toEqual({ steps: [], drift: [], problems: [] });
  });
});

describe('A pruned plan', () => {
  it('turns the drift into removals, after every other step', () => {
    const install: Step = { kind: 'install', folder: '/home/ada/.agents/skills' };
    const plan = { steps: [install], drift: ['stray'], problems: [] };

    const pruned = withDriftRemoved(plan);

    expect(pruned).toEqual({
      steps: [install, { kind: 'remove', name: 'stray' }],
      drift: [],
      problems: [],
    });
  });

  it('keeps the problems of the plan it prunes', () => {
    const problems: Problem[] = [{ kind: 'rotationUndeclared', name: 'builder-9' }];
    const plan = { steps: [], drift: ['stray'], problems };

    const pruned = withDriftRemoved(plan);

    expect(pruned.problems).toEqual(problems);
  });
});
