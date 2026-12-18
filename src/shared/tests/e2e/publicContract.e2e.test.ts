import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { refusalCodes } from '@/shared/domain/DomainError';
import { exitCodes } from '@/shared/infrastructure/cli/CommandFailure';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { answerInternalError } from '@/shared/infrastructure/daemon/requestRefusals';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { fetchDirectly } from '@/shared/tests/e2e/fetchDirectly';
import { contractPath } from '@/shared/tests/publicContract';
import { version } from '../../../../package.json' with { type: 'json' };

// The public contract of ADR 0019, read from a real daemon and the real CLI, must equal the
// committed file: any change to it is a reviewed change to that file (CONTRIBUTING.md, "The
// public contract"). RIPPLE_UPDATE_CONTRACT=1 rewrites the file instead; nothing else does.

setDefaultTimeout(e2eTimeoutMs);

const updating = process.env.RIPPLE_UPDATE_CONTRACT === '1';

const contractFile = 'src/shared/tests/e2e/fixtures/public-contract.json';

const changed = `The public contract changed: ${contractFile} no longer equals what the daemon and the CLI serve. If the change is intended, follow CONTRIBUTING.md, "The public contract": regenerate the file with RIPPLE_UPDATE_CONTRACT=1 bun test src/shared/tests/e2e/publicContract.e2e.test.ts and name each change and its class in the pull request.`;

// One invocation per command group, each printing its usage line (ADR 0013: exit 2).
const usageInvocations = [
  ['agent'],
  ['agent', 'contacts'],
  ['hold'],
  ['hook'],
  ['inspect'],
  ['config'],
  ['apply', '--bogus'],
  ['watch', 'extra'],
  ['waiting', 'extra'],
  ['call'],
  ['skill'],
  ['wake'],
  ['serve', '--bogus'],
  ['bogus'],
];

const lines = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

// A description is prose for the model, at any depth of a schema, as a refusal's message is
// (ADR 0017): it may change. A property named description holds an object, so it stays.
const withoutDescriptions = (schema: unknown): unknown =>
  Array.isArray(schema)
    ? schema.map(withoutDescriptions)
    : typeof schema === 'object' && schema !== null
      ? Object.fromEntries(
          Object.entries(schema)
            .filter(([key, value]) => key !== 'description' || typeof value !== 'string')
            .map(([key, value]) => [key, withoutDescriptions(value)]),
        )
      : schema;

// Only what ADR 0019 promises: names, schemas and hints. Titles and descriptions are prose.
// shortcut: the SDK serves the tools in one page, so the cursor path runs in no test and a cursor
// that never ends would recurse until the test times out; cap the pages once a page limit exists.
const listTools = async (client: Client, cursor?: string): Promise<object[]> => {
  const page = await client.listTools(cursor === undefined ? {} : { cursor });
  const tools = page.tools.map(({ name, inputSchema, outputSchema, annotations }) => ({
    name,
    inputSchema: withoutDescriptions(inputSchema),
    outputSchema: withoutDescriptions(outputSchema),
    annotations,
  }));
  return page.nextCursor === undefined
    ? tools
    : [...tools, ...(await listTools(client, page.nextCursor))];
};

const byName = (tools: object[]) =>
  tools.toSorted((a, b) => String(Object(a).name).localeCompare(String(Object(b).name)));

// A refusal of the request itself, before any tool runs: its HTTP status and JSON-RPC error.
const requestRefusal = async (why: string, response: Response) => {
  const { error } = (await response.json()) as {
    error: { code: number; data?: { code: string } };
  };
  return {
    why,
    status: response.status,
    jsonrpc: error.code,
    ...(error.data?.code === undefined ? {} : { code: error.data.code }),
  };
};

const mcpRequest = (daemon: RunningDaemon, headers: Record<string, string>) =>
  fetchDirectly(daemon.mcpUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: '{}',
  });

const operatorRefusalCode = async (
  daemon: RunningDaemon,
  path: string,
  headers: Record<string, string>,
) => {
  const { token: operatorToken } = OperatorToken.parseFile(
    await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8'),
  );
  const response = await fetchDirectly(daemon.mcpUrl.replace('/mcp', path), {
    headers: { authorization: `Bearer ${operatorToken}`, ...headers },
  });
  const { error } = (await response.json()) as { error: { code: string } };
  return error.code;
};

describe('The public contract', () => {
  let daemon: RunningDaemon;
  const clients: Partial<Record<ProtocolEra, Client>> = {};
  let noDaemon: string;

  beforeAll(async () => {
    // First, so the cleanup has it even when the daemon fails to start.
    noDaemon = await mkdtemp(join(tmpdir(), 'ripple-contract-'));
    daemon = await startDaemon();
    const token = (
      await runRipple(['agent', 'add', 'reader'], operatorEnvironment(daemon))
    ).stdout.trim();
    // One at a time, so the cleanup closes the first even when the second fails to connect.
    clients.modern = await connectAgent(daemon, token, 'modern');
    clients.legacy = await connectAgent(daemon, token, 'legacy');
  });

  // Each step runs even when an earlier one throws, and the first error still fails the run.
  afterAll(async () => {
    try {
      await clients.modern?.close();
    } finally {
      try {
        await clients.legacy?.close();
      } finally {
        try {
          await daemon?.stop();
        } finally {
          await Promise.all([
            daemon === undefined ? undefined : removeDataDirectory(daemon.dataDirectory),
            rm(noDaemon, { recursive: true, force: true }),
          ]);
        }
      }
    }
  });

  const connected = (era: ProtocolEra): Client => {
    const client = clients[era];
    if (client === undefined) {
      throw new Error(`The ${era} MCP session never connected.`);
    }
    return client;
  };

  const readContract = async () => {
    const modern = byName(await listTools(connected('modern')));
    // Both protocol eras must see the same tools: a difference is a contract change too.
    expect(byName(await listTools(connected('legacy')))).toEqual(modern);

    // shortcut: no request makes a real daemon fail, so this entry comes from the function the
    // daemon answers with, in process; read it from the wire once a test seam can make it fail.
    const internalFailure = spyOn(console, 'error').mockImplementation(() => {});
    const internal = await requestRefusal('a failure on its side', answerInternalError('probe'));
    internalFailure.mockRestore();
    const requests = [
      await requestRefusal(
        'an Origin header, or a Host other than loopback',
        await mcpRequest(daemon, { origin: 'http://example.com' }),
      ),
      await requestRefusal('no agent token', await mcpRequest(daemon, {})),
      await requestRefusal(
        'an agent token Ripple refuses',
        await mcpRequest(daemon, { authorization: 'Bearer not-a-token' }),
      ),
      internal,
    ];
    const operatorCodes = [
      await operatorRefusalCode(daemon, '/operator/agents', { 'ripple-version': '0.0.0' }),
      await operatorRefusalCode(daemon, '/operator/bogus', {
        'ripple-version': version,
      }),
    ];
    const wireCodes = requests.flatMap((request) => ('code' in request ? [request.code] : []));

    const environment = {
      RIPPLE_DATA_DIR: join(noDaemon, 'no-daemon'),
      RIPPLE_PORT: '1',
    };
    const help = await runRipple(['--help'], environment);
    // The exit codes the list allows are taken from the code; these two show they reach the shell.
    const unreachable = await runRipple(['agent', 'list'], environment, noDaemon);
    const usage = await Promise.all(
      usageInvocations.map(async (args) => {
        const result = await runRipple(args, environment, noDaemon);
        return {
          command: `ripple ${args.join(' ')}`,
          stdout: lines(result.stdout),
          stderr: lines(result.stderr),
          exitCode: result.exitCode,
        };
      }),
    );

    return {
      tools: modern,
      refusals: {
        codes: [...new Set([...refusalCodes, ...wireCodes, ...operatorCodes])].toSorted(),
        requests,
      },
      cli: {
        help: lines(help.stdout),
        usage,
        exits: [
          { command: 'ripple --help', exitCode: help.exitCode },
          { command: 'ripple agent list, with no daemon', exitCode: unreachable.exitCode },
        ],
      },
      exitCodes: [...exitCodes].toSorted((a, b) => a - b),
    };
  };

  it('equals the committed contract', async () => {
    const contract = await readContract();

    if (updating) {
      // CI must compare, never rewrite: a variable left set would turn the check green.
      expect(process.env.CI, 'RIPPLE_UPDATE_CONTRACT is refused in CI').toBeUndefined();
      await writeFile(contractPath, `${JSON.stringify(contract, null, 2)}\n`);
      const format = Bun.spawnSync(['bunx', 'biome', 'format', '--write', contractPath]);
      expect(format.exitCode).toBe(0);
      // An exported variable would keep every run green while it rewrites the file.
      throw new Error(
        `${contractFile} rewritten. Review its diff, then run the test again without RIPPLE_UPDATE_CONTRACT.`,
      );
    }
    const text = await readFile(contractPath, 'utf8').catch(() => {
      throw new Error(`${contractFile} is missing. ${changed}`);
    });
    const committed = (() => {
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`${contractFile} is not JSON. ${changed}`);
      }
    })();
    try {
      expect(contract).toEqual(committed);
      // toEqual ignores the order of keys; the file's order is part of its review.
      expect(JSON.stringify(contract)).toBe(JSON.stringify(committed));
    } catch (error) {
      throw new Error(`${changed}\n${error instanceof Error ? error.message : String(error)}`);
    }
  });
});
