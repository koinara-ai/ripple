import { describe, expect, it } from 'bun:test';
import { agentStatusesOf, paneIdOf, paneProcessGroupsOf } from '../herdr';

// Synthetic replies shaped like Herdr 0.9.5's, one JSON object per command, as the CLI prints them.
const workspaceCreated = JSON.stringify({
  id: 'cli:workspace:create',
  result: {
    root_pane: {
      agent_status: 'unknown',
      cwd: '/runs/r1/workspace',
      pane_id: 'w1:p1',
      tab_id: 'w1:t1',
    },
    tab: { tab_id: 'w1:t1' },
    type: 'workspace_created',
    workspace: { workspace_id: 'w1' },
  },
});

const paneSplit = JSON.stringify({
  id: 'cli:pane:split',
  result: {
    pane: { agent_status: 'unknown', pane_id: 'w1:p2', tab_id: 'w1:t1' },
    type: 'pane_info',
  },
});

describe("The pane Herdr's reply names", () => {
  it('is the root pane of a workspace it created', () => {
    const pane = paneIdOf(workspaceCreated, 'root_pane');

    expect(pane).toBe('w1:p1');
  });
  it('is the new pane of a split', () => {
    const pane = paneIdOf(paneSplit, 'pane');

    expect(pane).toBe('w1:p2');
  });
  it('is refused when the reply names no pane', () => {
    const renamed = JSON.stringify({ id: 'cli:pane:split', result: { pane: { id: 'w1:p2' } } });

    const read = () => paneIdOf(renamed, 'pane');

    expect(read).toThrow('Herdr named no pane in its reply');
  });
  it('is refused when the reply is an error', () => {
    const refused = JSON.stringify({
      error: { code: 'pane_not_found', message: 'pane not found' },
      id: 'cli:pane:split',
    });

    const read = () => paneIdOf(refused, 'pane');

    expect(read).toThrow('Herdr named no pane in its reply');
  });
});

const agentListed = (agents: Record<string, unknown>[]) =>
  JSON.stringify({ id: 'cli:agent:list', result: { agents, type: 'agent_list' } });

const listedAgent = (name: string, pane: string, status: string) => ({
  agent: name === 'coordinator' ? 'omp' : 'opencode',
  agent_status: status,
  cwd: '/runs/r1/workspace',
  focused: name === 'coordinator',
  interactive_ready: true,
  name,
  pane_id: pane,
  revision: 2,
  state_change_seq: 1,
  tab_id: 'w1:t1',
  workspace_id: 'w1',
});

describe('The agent statuses Herdr lists', () => {
  it("gives each pane its agent's status", () => {
    const reply = agentListed([
      listedAgent('coordinator', 'w1:p1', 'idle'),
      listedAgent('builder', 'w1:p2', 'working'),
    ]);

    const statuses = agentStatusesOf(reply);

    expect(statuses).toEqual({ 'w1:p1': 'idle', 'w1:p2': 'working' });
  });
  it('is refused when an agent reports a status outside the known set', () => {
    const reply = agentListed([listedAgent('coordinator', 'w1:p1', 'thinking')]);

    const read = () => agentStatusesOf(reply);

    expect(read).toThrow('Herdr listed an agent without a known status and pane');
  });
  it('is refused when the reply lists no agents field', () => {
    const reply = JSON.stringify({
      id: 'cli:agent:list',
      result: { panes: [], type: 'agent_list' },
    });

    const read = () => agentStatusesOf(reply);

    expect(read).toThrow('Herdr listed no agents field');
  });
  it('keeps keys it does not read, so a Herdr that adds one still runs', () => {
    const reply = agentListed([{ ...listedAgent('builder', 'w1:p2', 'done'), completion_seq: 4 }]);

    const statuses = agentStatusesOf(reply);

    expect(statuses).toEqual({ 'w1:p2': 'done' });
  });
});

const processInfo = (shell: unknown, foreground: unknown) =>
  JSON.stringify({
    id: 'cli:pane:process_info',
    result: {
      process_info: {
        foreground_process_group_id: foreground,
        foreground_processes: [
          { argv: ['opencode', '--auto', '--standalone'], name: 'opencode', pid: foreground },
        ],
        pane_id: 'w1:p2',
        shell_pid: shell,
      },
      type: 'pane_process_info',
    },
  });

describe('The processes of a Herdr pane', () => {
  it("are its shell and the agent's foreground process group", () => {
    const groups = paneProcessGroupsOf(processInfo(40973, 41200));

    expect(groups).toEqual([40973, 41200]);
  });
  it.each([
    ['no shell', undefined, 41200],
    ['a shell named as text', '40973', 41200],
    ['a shell of 0', 0, 41200],
    ['the system process', 1, 41200],
    ['a negative foreground group', 40973, -41200],
    ['no foreground group', 40973, undefined],
  ])(
    "are refused for %s, which a signal would turn on the operator's processes",
    (_case, shell, foreground) => {
      const read = () => paneProcessGroupsOf(processInfo(shell, foreground));

      expect(read).toThrow('Herdr reported no process of its own for the pane');
    },
  );
});
