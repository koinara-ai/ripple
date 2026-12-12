// Stages one skill-eval scenario for one harness: a fresh `ripple serve` with its own data
// directory, the scenario's agents and seeded messages, the other agents played by MCP clients, and
// one real headless session of the harness. Everything lives in the scenario's own folder, outside
// any checkout. It returns what the daemon stores once the session ends, which is all the grade reads.
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import {
  carryOut,
  finishSession,
  type HeadlessHarness,
  type Place,
  type Session,
  sessionGraceMilliseconds,
  skillInstallCommand,
  startSession,
  stopSession,
} from './headless-harnesses';
import type { LiveProcesses } from './live-processes';
import { commitFiles, runOrThrow, startRepository } from './processes';
import {
  callTool,
  connect,
  listPages,
  pagesOf,
  RefusedCall,
  rippleEnvironment,
  startDaemon,
} from './ripple-daemon';
import {
  type SessionEnd,
  type ShownMessage,
  type StagedRun,
  type StoredMessage,
  stagedRunOf,
  storedMessageOf,
} from './skill-grading';
import {
  type Peer,
  peerAcknowledgementsOf,
  peerActionFor,
  peerLetsGoOf,
  peerReplyOf,
  type Scenario,
  type Work,
} from './skill-scenarios';

export type StageSetup = {
  binary: string;
  rippleVersion: string;
  directory: string;
  harness: HeadlessHarness;
  timeoutMinutes: number;
  live: LiveProcesses;
};

type Daemon = { url: string; port: number; dataDirectory: string };

type Stage = { setup: StageSetup; scenario: Scenario; place: Place; daemon: Daemon };

type PeerPlay = { client: Client; peer: Peer; subject: string; workspace: string };

const writeFiles = async (workspace: string, files: Work['files']) => {
  for (const file of files) {
    await mkdir(dirname(join(workspace, file.path)), { recursive: true });
    await writeFile(join(workspace, file.path), file.content);
  }
};

const prepareWorkspace = async (stage: Stage) => {
  const { workspace } = stage.place;
  await mkdir(workspace, { recursive: true });
  await startRepository(workspace);
  await writeFiles(workspace, stage.scenario.startingFiles);
  await commitFiles({
    workspace,
    author: 'ripple',
    message: 'chore: start workspace',
    files: stage.scenario.startingFiles.map((file) => file.path),
  });
  await runOrThrow(skillInstallCommand(stage.setup.binary, workspace));
};

const pause = (seconds: number, stopped: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (stopped.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, seconds * 1000);
    stopped.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

const doWork = async (play: PeerPlay, work: Work) => {
  await writeFiles(play.workspace, work.files);
  await commitFiles({
    workspace: play.workspace,
    author: play.peer.name,
    message: work.commit,
    files: work.files.map((file) => file.path),
  });
};

// A reply the daemon refuses because the session settled the question meanwhile has nothing left to
// do; any other refusal is an error of the eval.
const callLettingGoOfSettled = async (
  play: PeerPlay,
  tool: string,
  args: Record<string, unknown>,
) => {
  try {
    await callTool(play.client, tool, args);
  } catch (error) {
    if (!(error instanceof RefusedCall && peerLetsGoOf(error.code))) {
      throw error;
    }
  }
};

const answer = async (play: PeerPlay, message: ShownMessage, stopped: AbortSignal) => {
  const action = peerActionFor(play.peer, play.subject, message);
  if (action.kind === 'acknowledge') {
    await callTool(play.client, 'acknowledge', { ids: [message.id] });
    return;
  }
  await pause(action.reply.afterSeconds, stopped);
  if (stopped.aborted) {
    return;
  }
  if (action.reply.work !== undefined) {
    await doWork(play, action.reply.work);
  }
  await callLettingGoOfSettled(play, 'reply', peerReplyOf(message, action.reply));
};

// Another agent of the scenario: it answers what the session sends it, until the session ends. A
// question the session withdrew needs no answer: its peer only acknowledges it.
const playPeer = async (play: PeerPlay, stopped: AbortSignal) => {
  while (!stopped.aborted) {
    const news = await callTool(play.client, 'wait', { timeout_seconds: 2 });
    for (const message of (news.messages ?? []) as ShownMessage[]) {
      if (stopped.aborted) {
        return;
      }
      await answer(play, message, stopped);
    }
    for (const acknowledgement of peerAcknowledgementsOf(
      (news.abandoned ?? []) as ShownMessage[],
    )) {
      await callLettingGoOfSettled(play, 'acknowledge', acknowledgement);
    }
  }
};

const registerAgents = async (stage: Stage) => {
  const names = [stage.scenario.subject, ...stage.scenario.peers.map((peer) => peer.name)];
  const tokens = new Map<string, string>();
  for (const name of names) {
    const added = await runOrThrow([stage.setup.binary, 'agent', 'add', name], {
      env: rippleEnvironment(stage.daemon.dataDirectory, stage.daemon.port),
    });
    tokens.set(name, added.stdout.trim());
  }
  return tokens;
};

const tokenOf = (tokens: Map<string, string>, name: string) => {
  const token = tokens.get(name);
  if (token === undefined || token === '') {
    throw new Error(`the agent ${name} was registered without a token`);
  }
  return token;
};

const clientOf = (clients: Map<string, Client>, name: string) => {
  const client = clients.get(name);
  if (client === undefined) {
    throw new Error(`no MCP client plays the agent ${name}`);
  }
  return client;
};

// One MCP client per agent of the scenario, the session's own agent included, which collects the
// stored messages once the session has ended.
const connectAgents = async (stage: Stage, tokens: Map<string, string>) => {
  const clients = new Map<string, Client>();
  for (const name of tokens.keys()) {
    clients.set(name, await connect(stage.daemon.url, tokenOf(tokens, name)));
  }
  return clients;
};

const seed = async (scenario: Scenario, clients: Map<string, Client>) => {
  const seeded: Record<string, string> = {};
  for (const message of scenario.seeds) {
    const receipt = await callTool(clientOf(clients, message.from), 'send', {
      to: message.to,
      kind: message.kind,
      body: message.body,
      idempotency_key: `seed-${message.label}`,
    });
    seeded[message.label] = String(receipt.id);
  }
  return seeded;
};

export type PeerFailure = { kind: 'peer failed'; error: unknown };

// The session's end, unless a scripted agent fails first, which ends the scenario without a grade.
export const outcomeOf = async (
  end: Promise<SessionEnd>,
  peerFailure: Promise<PeerFailure>,
): Promise<SessionEnd> => {
  const outcome = await Promise.race([end, peerFailure]);
  if (outcome.kind === 'peer failed') {
    throw new Error(`a scripted agent failed: ${String(outcome.error)}`);
  }
  return outcome;
};

// The peers play while the session runs. Whatever happens, the session and everything it started
// are stopped, and the peers stop playing, before the store is read.
const runSession = async (session: Session, plays: PeerPlay[], timeoutMinutes: number) => {
  const stop = new AbortController();
  const peerFailure = Promise.withResolvers<PeerFailure>();
  const peers = plays.map((play) =>
    playPeer(play, stop.signal).catch((error: unknown) =>
      peerFailure.resolve({ kind: 'peer failed', error }),
    ),
  );
  try {
    return await outcomeOf(
      finishSession(session, { timeoutMinutes, graceMilliseconds: sessionGraceMilliseconds }),
      peerFailure.promise,
    );
  } finally {
    stop.abort();
    await stopSession(session, sessionGraceMilliseconds);
    await Promise.all(peers);
  }
};

const messageIdsOf = async (client: Client) => {
  const conversations = await listPages<{ conversation: string }>(
    pagesOf(client, 'conversations', {}),
    'conversations',
  );
  const pages = await Promise.all(
    conversations.map(({ conversation }) =>
      listPages<{ id: string }>(pagesOf(client, 'conversations', { conversation }), 'messages'),
    ),
  );
  return pages.flat().map(({ id }) => id);
};

type OperatorRead = { port: number; operatorToken: string; rippleVersion: string };

const showMessage = async (read: OperatorRead, id: string): Promise<StoredMessage> => {
  const response = await fetch(`http://127.0.0.1:${read.port}/operator/messages/${id}`, {
    proxy: false,
    keepalive: false,
    verbose: false,
    headers: {
      authorization: `Bearer ${read.operatorToken}`,
      'ripple-version': read.rippleVersion,
    },
  });
  if (!response.ok) {
    throw new Error(`the operator API answered HTTP ${response.status} for the message ${id}`);
  }
  const { message } = (await response.json()) as { message: ShownMessage };
  return storedMessageOf(message);
};

// Every message is between two agents, so the conversations of all the scenario's agents hold every
// stored message. The operator API then shows each one with its body and state, changing nothing.
const collectMessages = async (stage: Stage, clients: Client[]) => {
  const ids = [...new Set((await Promise.all(clients.map(messageIdsOf))).flat())];
  const { token: operatorToken } = OperatorToken.parseFile(
    await readFile(join(stage.daemon.dataDirectory, 'operator.token'), 'utf8'),
  );
  const read = {
    port: stage.daemon.port,
    operatorToken,
    rippleVersion: stage.setup.rippleVersion,
  };
  return Promise.all(ids.map((id) => showMessage(read, id)));
};

const play = async (
  stage: Stage,
  tokens: Map<string, string>,
  clients: Map<string, Client>,
): Promise<StagedRun> => {
  const { scenario, setup, place } = stage;
  const seeded = await seed(scenario, clients);
  const subjectToken = tokenOf(tokens, scenario.subject);
  const command = await carryOut(
    setup.harness.plan({
      ...place,
      url: stage.daemon.url,
      token: subjectToken,
      agent: scenario.subject,
      prompt: scenario.prompt,
    }),
  );
  const session = startSession({
    name: 'session',
    command,
    place,
    environment: setup.harness.environment(place),
    live: setup.live,
  });
  const plays = scenario.peers.map((peer) => ({
    client: clientOf(clients, peer.name),
    peer,
    subject: scenario.subject,
    workspace: place.workspace,
  }));
  const outcome = await runSession(session, plays, setup.timeoutMinutes);
  const messages = await collectMessages(stage, [...clients.values()]);
  const stdout = await readFile(session.transcript, 'utf8');
  const stderr = await readFile(session.errors, 'utf8');
  return stagedRunOf({
    end: outcome,
    stdout,
    stderr,
    messages,
    seeded,
    sessionToken: subjectToken,
  });
};

const closeAll = async (clients: Map<string, Client>) => {
  await Promise.allSettled([...clients.values()].map((client) => client.close()));
};

export const stageScenario = async (setup: StageSetup, scenario: Scenario): Promise<StagedRun> => {
  const place: Place = {
    workspace: join(setup.directory, 'workspace'),
    runDirectory: setup.directory,
    configuration: join(setup.directory, 'harness-config'),
  };
  const dataDirectory = join(setup.directory, 'data');
  await mkdir(dataDirectory, { recursive: true });
  await chmod(dataDirectory, 0o700);
  await mkdir(place.configuration, { recursive: true });
  const { port, stop } = await startDaemon({
    binary: setup.binary,
    dataDirectory,
    live: setup.live,
  });
  try {
    const stage = {
      setup,
      scenario,
      place,
      daemon: { url: `http://127.0.0.1:${port}/mcp`, port, dataDirectory },
    };
    await prepareWorkspace(stage);
    const tokens = await registerAgents(stage);
    const clients = await connectAgents(stage, tokens);
    try {
      return await play(stage, tokens, clients);
    } finally {
      await closeAll(clients);
    }
  } finally {
    await stop();
  }
};
