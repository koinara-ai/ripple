# Bun's idle timeout on a held request

Measured on 2026-12-13, Bun 1.4.5, macOS arm64, for ADR 0043: does a fetch that the daemon holds end as an error at Bun's idle timeout, and does `timeout: false` prevent it? OMP runs on the user's Bun (`#!/usr/bin/env bun`, Bun 1.4.4 or later required by OMP 19.4.11).

## The probe

Two local listeners: one never answers; one answers with a streamed `text/event-stream` body that never sends a byte. Against each, one fetch with Bun's default and one with `timeout: false`, all with `proxy: false`, `keepalive: false` and `verbose: false`. The run lasts 420 s.

```ts
// Two listeners: one never answers; one sends SSE headers at once and then nothing, as a held 2025-era MCP call.
const silent = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Promise<Response>(() => {}) });
const streaming = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/event-stream' } }) });
const t0 = performance.now();
const ms = () => Math.round(performance.now() - t0);
const attempt = async (label: string, port: number | undefined, init: Record<string, unknown>) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', proxy: false, keepalive: false, verbose: false, ...init } as RequestInit);
    console.log(label, 'headers at', ms());
    await response.text();
    console.log(label, 'body ended at', ms());
  } catch (e) {
    console.log(label, 'failed', (e as Error).name, (e as Error).message, 'at', ms());
  }
};
void attempt('silent/default', silent.port, {});
void attempt('silent/timeout:false', silent.port, { timeout: false });
void attempt('stream/default', streaming.port, {});
void attempt('stream/timeout:false', streaming.port, { timeout: false });
await Bun.sleep(Number(process.argv[2]));
console.log(Bun.version, 'end at', ms());
process.exit(0);
```

Run as `bun idle-timeout.ts 420000`.

## The output, whole

```text
stream/default failed TimeoutError The operation timed out. at 360167
silent/default failed TimeoutError The operation timed out. at 360167
1.4.5 end at 420004
exit 0
```

## What it shows

- With Bun's default, both fetches fail with `TimeoutError` at 360 s.
- With `timeout: false`, neither fails nor answers by 420 s: no line is printed for them before the run ends.
- No "headers at" line is printed for the streaming listener: Bun did not deliver its headers before a first body byte, so this probe does not separate "no headers" from "headers, then an idle body".
- A shorter probe on the same host, whose script and log were not kept, saw neither `BUN_CONFIG_HTTP_IDLE_TIMEOUT=1500` nor `timeout: 2000` end a held fetch within 5 s, so on 1.4.5 only `timeout: false` is relied on.
