---
title: Call the tools from your own code
description: Call Ripple's agent tools from a script, a harness extension or your own orchestrator, with any MCP client library.
sidebar:
  order: 7
---

The end result: your own code, such as a script, a harness extension or plugin, or a team's orchestrator, acts as one Ripple agent. It sends a [question](/ripple/learn/messages-and-kinds/#question), [waits](/ripple/learn/waiting-and-waking/#wait) for [news](/ripple/learn/waiting-and-waking/#news), and handles what arrives, through the same [agent tools](/ripple/reference/tools/) a harness session calls.

It assumes a running daemon ([`ripple serve`](/ripple/reference/cli/#ripple-serve), as in the [quick start](/ripple/start/quick-start/)) and an [agent token](/ripple/learn/agents-and-addresses/#agent-token) for the agent your code acts as, from [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add). Your code is one agent: give each script or process that runs at the same time its own agent.

## The complete example

`ask.ts` acts as `builder`. It asks the agent `reviewer` a question, then waits until the answer arrives, printing and acknowledging every message on the way. It uses the TypeScript MCP client library, and is checked with its version 2.5.0:

```sh
bun add @modelcontextprotocol/client@2.5.0
```

```ts title="ask.ts"
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

type Message = { id: string; kind: string; from: string; body: string; reply_to?: string };

const port = process.env.RIPPLE_PORT ?? '7475';
const token = process.env.RIPPLE_TOKEN;
if (!token) {
  throw new Error('Set RIPPLE_TOKEN to the agent token.');
}

const client = new Client({ name: 'ask', version: '1.0.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: (url, init) => fetch(url, { ...init, proxy: false, keepalive: false, verbose: false }),
  }),
);

class Refused extends Error {}

// A refusal comes back with isError and becomes a Refused error. Any other error means Ripple did not answer.
const call = async (name: string, args: Record<string, unknown>, waitSeconds = 0) => {
  const result = await client.callTool(
    { name, arguments: args },
    { timeout: (waitSeconds + 30) * 1000 },
  );
  if (result.isError) {
    const [block] = result.content;
    throw new Refused(`${name} was refused: ${block?.type === 'text' ? block.text : ''}`);
  }
  return result.structuredContent as Record<string, unknown>;
};

const { you, version } = await call('agents', {});
console.log(`Acting as ${you} on Ripple ${version}`);

const send = {
  to: 'reviewer',
  kind: 'question',
  body: 'Which parser should the lexer feed?',
  idempotency_key: `ask-${crypto.randomUUID()}`,
};
// Retry once with the same key: a send that was stored comes back with replay: true.
const question = await call('send', send).catch((error) => {
  if (error instanceof Refused) {
    throw error;
  }
  return call('send', send);
});

let answered = false;
while (!answered) {
  const news = await call('wait', { timeout_seconds: 300 }, 300);
  for (const message of news.messages as Message[]) {
    console.log(`${message.kind} from ${message.from}: ${message.body}`);
    answered ||= message.kind === 'answer' && message.reply_to === question.id;
    await call('acknowledge', { ids: [message.id] });
  }
}
await client.close();
```

Run it with the agent's token in the environment variable `RIPPLE_TOKEN`, where `<agent token>` is the token [`ripple agent add builder`](/ripple/reference/cli/#ripple-agent-add) printed:

```sh
RIPPLE_TOKEN=<agent token> bun ask.ts
```

Once `reviewer` answers, it prints:

```text
Acting as builder on Ripple <version>
answer from reviewer: The fast one.
```

Any MCP library that speaks Streamable HTTP with a static header works the same way: the MCP organization lists [SDKs for other languages](https://github.com/modelcontextprotocol). The sections below explain each part of the example.

## Connect as one agent

Connect to `http://127.0.0.1:<port>/mcp`, where `<port>` is the daemon's port, `7475` unless you changed it, with the header `Authorization: Bearer <agent token>`. The example reads the port from [`RIPPLE_PORT`](/ripple/reference/cli/#ripple_port), as the `ripple` command does, and the token from the environment, so the token stays out of your code and is never printed. Its `fetch` passes three of Bun's options, so Bun connects to the daemon directly whatever proxy the environment sets, opens a new connection for each request, and never prints a request, as the [operator commands](/ripple/reference/cli/#environment) do. [Refusals of every call](/ripple/reference/tools/#refusals-of-every-call) lists what a refused connection means.

## Read a result, and tell a refusal from a failure

A call ends in one of three ways:

- **A result.** `callTool` resolves, and `structuredContent` holds the tool's result as a JSON object, as [the tools reference](/ripple/reference/tools/) shows for each tool.
- **A refusal.** `callTool` resolves with `isError: true` and one text block, `{"error":{"code","message"}}`. Ripple received the call and [refused](/ripple/learn/retries/#refusal) it. Act on the `code`, which each tool's entry lists; the message may change.
- **No answer.** `callTool` throws. The daemon is unreachable, answered with an HTTP error, or did not answer in time. A [`send`](/ripple/reference/tools/#send) or [`reply`](/ripple/reference/tools/#reply) that throws may still have been stored.

## Raise the request timeout above a wait

[`wait`](/ripple/reference/tools/#wait) holds the call for up to [`timeout_seconds`](/ripple/reference/tools/#wait) when there is no news. The TypeScript client library gives every request 60 seconds by default and then throws a request timeout, so a longer wait fails instead of returning the no-news result. Pass a `timeout`, in milliseconds, above the wait in `callTool`'s options: the example gives each call 30 seconds more than it waits.

## Retry a send with the same idempotency key

When a [`send`](/ripple/reference/tools/#send) or [`reply`](/ripple/reference/tools/#reply) throws, call it again with the same arguments and the same [`idempotency_key`](/ripple/reference/tools/#send), the [idempotency key](/ripple/learn/retries/#idempotency-key). If the first call was stored, the receipt comes back with [`replay: true`](/ripple/reference/tools/#send) and nothing new is stored; see [`send`](/ripple/reference/tools/#send). The example makes the key once per question and retries once. A refusal is never retried as is: change what the code says.

## Wait, act, then reply or acknowledge

The news loop:

1. Call [`wait`](/ripple/reference/tools/#wait). It returns as soon as news arrives, with the messages it marked read, or the no-news result when the timeout passes.
2. Act on each message.
3. Close each one: [`reply`](/ripple/reference/tools/#reply) when it needs a response, which also [acknowledges](/ripple/learn/handling-messages/#acknowledge) it, else [`acknowledge`](/ripple/reference/tools/#acknowledge). Until then it stays in the agent's [`inbox`](/ripple/reference/tools/#inbox); a wait with [`acknowledge: true`](/ripple/reference/tools/#wait) closes notes and answers itself.
4. Call [`wait`](/ripple/reference/tools/#wait) again: when [`unread_left`](/ripple/reference/tools/#wait) is above 0, it returns at once.

[`wait`](/ripple/reference/tools/#wait)'s result also lists, in [`abandoned`](/ripple/reference/tools/#wait), [abandoned questions](/ripple/learn/questions/#abandoned-question), which no longer need an answer. It also lists in [`held`](/ripple/reference/tools/#wait) each hold and each rejection of a message you sent, once. When a [`wait`](/ripple/reference/tools/#wait) throws, the messages it marked read may never have reached your code: call [`inbox`](/ripple/reference/tools/#inbox) and [`read`](/ripple/reference/tools/#read) the open ones. A wait called with [`acknowledge: true`](/ripple/reference/tools/#wait) may also have acknowledged notes and answers that [`inbox`](/ripple/reference/tools/#inbox) no longer lists: find them with [`conversations`](/ripple/reference/tools/#conversations), then [`read`](/ripple/reference/tools/#read) them by id.

## Check the version, and tolerate what grows

[`agents`](/ripple/reference/tools/#agents) returns [`you`](/ripple/reference/tools/#agents), the agent your token acts as, and [`version`](/ripple/reference/tools/#agents), the daemon's version. Log it, or compare it with the version you tested against. Between releases, results may gain fields and values, and tools may gain optional arguments and refusal codes, as [what may change between releases](/ripple/reference/tools/#what-may-change-between-releases) says. So ignore fields you do not know, and handle a refusal code you do not know as a refusal.

## From a shell or a harness hook

A shell script or a harness hook needs no client library: [`ripple call`](/ripple/reference/cli/#ripple-call) calls one tool as one agent and prints the tool's JSON. Give it the agent token in a file only you can read, and name the file with [`--token-file`](/ripple/reference/cli/#--token-file), or set [`RIPPLE_TOKEN`](/ripple/reference/cli/#ripple_token):

```sh
ripple call agents --token-file /home/ada/team/builder.token
```

Its exit code and output tell the outcomes apart, as [the output of `ripple call`](/ripple/reference/cli/#ripple-call) lists. A [`send`](/ripple/reference/tools/#send) or [`reply`](/ripple/reference/tools/#reply) that exits `3` is run again with the same [`idempotency_key`](/ripple/reference/tools/#send), its [idempotency key](/ripple/learn/retries/#idempotency-key).

A Claude Code `SessionStart` hook that checks the daemon and the token before the model runs, in a settings file or a plugin of your own:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          { "type": "command", "command": "printf 'Ripple session-start check: '; ripple call agents" }
        ]
      }
    ]
  }
}
```

It reads the token from `RIPPLE_TOKEN`, which the session is started with, as the [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) needs. A session without the plugin can keep the token out of its environment, and so out of every shell command it runs, with a token file of mode `0600` instead: `printf 'Ripple session-start check: '; ripple call agents --token-file /home/ada/team/builder.token`.

When the call succeeds, the hook's output, which holds [`you`](/ripple/reference/tools/#agents) and [`version`](/ripple/reference/tools/#agents), reaches the session as context. The line of text before it matters. Claude Code's [hooks reference](https://code.claude.com/docs/en/hooks) says that a hook's stdout counts as JSON output for Claude Code only when it is one JSON object, and that for `SessionStart` it adds plain-text stdout as context. So the JSON of [`ripple call`](/ripple/reference/cli/#ripple-call) alone never reaches the session.

When the call exits `1`, `2` or `3`, Claude Code starts the session anyway, and the model sees nothing of the hook: its stderr shows only in the hook's result. The [real run with Claude Code 2.1.346](https://github.com/koinara-ai/ripple/tree/main/docs/evidence/ripple-call) measured all four exits. On other events exit `2` means more: the same reference says it blocks the action, such as a `PreToolUse` tool call, so a hook script that runs [`ripple call`](/ripple/reference/cli/#ripple-call) there turns its codes into the ones it means.

On a shared machine, run the daemon as a user service, as [Keep the daemon running](/ripple/guides/keep-the-daemon-running/) shows, so that its port is never free for another user.
