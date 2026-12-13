# OMP's RPC mode and an idle send, probed

Measured on 2026-12-13, OMP 19.4.11 (`omp/19.4.11`), Bun 1.4.5, macOS arm64, for ADR 0043, before the real run: does `omp --mode rpc` load a project extension, does an idle `pi.sendUserMessage` start a turn there, and does `ctx.isIdle()` report idle inside an `agent_end` handler?

## The probe

One session started through `scripts/headless-harnesses.ts` (`startSession` with `ompRpcCommand`, stdin kept open, stdout stamped), in a workspace of a run folder of its own, with OMP's isolated HOME and an `OMP_DAEMON_DIR` of the run's own. Its workspace held one throwaway extension, `.omp/extensions/probe.ts`, which logged each event with `ctx.isIdle()`, and three seconds after `session_start` sent one user message while idle:

```ts
import { appendFileSync } from 'node:fs';

const log = (entry: Record<string, unknown>) =>
  appendFileSync(String(process.env.PROBE_LOG), `${JSON.stringify({ at: Date.now(), ...entry })}\n`);

export default function probe(pi: any) {
  pi.on('session_start', (_e: unknown, ctx: any) => {
    log({ ev: 'session_start', kind: ctx.agent?.kind, idle: ctx.isIdle() });
    setTimeout(() => {
      log({ ev: 'send', idle: ctx.isIdle() });
      pi.sendUserMessage('Reply with the single word OK, and nothing else.').then(
        () => log({ ev: 'sent' }),
        (error: unknown) => log({ ev: 'send_failed', error: String(error) }),
      );
    }, 3000);
  });
  pi.on('agent_start', () => log({ ev: 'agent_start' }));
  pi.on('agent_end', (e: any, ctx: any) => {
    log({ ev: 'agent_end', idle: ctx.isIdle(), willContinue: e?.willContinue });
    setTimeout(() => log({ ev: 'agent_end+0', idle: ctx.isIdle() }), 0);
    setTimeout(() => log({ ev: 'agent_end+200', idle: ctx.isIdle() }), 200);
  });
}
```

## Its log, whole

The `at` values are milliseconds since the epoch, read by the extension.

```text
{"at":1797139537821,"ev":"session_start","kind":"main","idle":true}
{"at":1797139540826,"ev":"send","idle":true}
{"at":1797139540863,"ev":"agent_start"}
{"at":1797139542124,"ev":"agent_end","idle":true}
{"at":1797139542127,"ev":"sent"}
{"at":1797139542128,"ev":"agent_end+0","idle":true}
{"at":1797139542329,"ev":"agent_end+200","idle":true}
```

The session's RPC frames, in order: `ready extension_ui_request advisor_cost_changed available_commands_update agent_start turn_start message_start message_end message_start message_update message_update message_update message_end turn_end agent_end extension_ui_request session_settled`.

## What it shows

- RPC mode loads a project extension, and binds it to the main session (`kind: "main"`).
- An idle `sendUserMessage` starts a turn: `agent_start` came 37 ms after the send.
- The send's promise resolves only after that turn's `agent_end`, so a send that OMP admitted resolves late. That one it refused rejects is OMP's doc comment, not measured here: "Rejects with `PromptDroppedError` if the message was not admitted" (`extensibility/extensions/types.ts`, line 2490).
- `ctx.isIdle()` is already `true` inside the `agent_end` handler: a count kept for a blocked session is sent at the end of a turn, and the 1-second recheck serves only a session blocked between turns.
- The real run later showed that OMP's RPC wire also reports each stopped model loop inside a run as an `agent_end` with `isTerminal: false` ("False when a continuation or async delivery remains", `modes/rpc/wire/events.ts`, line 33). The extension's own `agent_end` carries `willContinue` for the same case (`extensibility/extensions/lifecycle-mirror.ts`, line 23 on), and the extension waits for the final one.
