# Load test: how far one daemon goes

Run on 2026-12-11 against the compiled binary, for [issue #52](https://github.com/ivanzamarro/ripple/issues/52). v0.1 promises one machine and "a few dozen agents" ([ADR 0012](../../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md)). This report measures how far that holds, and where and how it breaks.

**In short.** One daemon served 1,000 connected agents without losing, duplicating or sticking a message. Up to 500 agents and about 500 sends a second, a message reaches the recipient's `wait` in 1.5 to 2.5 ms at the median and under 50 ms at p99. The ceiling is the daemon's one thread: at about 700 to 800 sends a second (some 2,100 tool calls a second) it is saturated and the delivery median climbs past 100 ms. 1,000 agents sending 500 messages a second sit at that edge, and how far past it depends on what else the machine runs. The first limit a user meets is that ceiling; then the SDK's 1,024 notification streams, at about 1,000 2026-era sessions; then, until its fix, the stop crash below, past about 2,000 held waits. The open-file limit binds only as a hard limit: the daemon raises its soft limit to the hard one, so launchd's default soft limit of 256 does not bind it. The load test found two bugs: every `wait` walked the agent's whole history ([#130](https://github.com/ivanzamarro/ripple/issues/130), fixed with this report), and a stop with more than about 2,000 waits held crashed the daemon ([#145](https://github.com/ivanzamarro/ripple/issues/145), fixed after this report).

## Environment

- OS: macOS 26.5 (Darwin 25.5.0), arm64
- CPU: Apple M1 Pro, 10 cores
- Memory: 32 GiB
- Bun: 1.4.5, with the system SQLite 3.51.0
- Ripple: 0.2.0 at `main` 2b7a5df (with #131 and #154) plus the index migration of this change, built from commit e30c33d of this branch ("fixed binary"); the 0.2.0 release binary for the "before" run of #130 and the first soak. The second soak ran on an earlier build of this branch, on `main` before #131 and #154 (see [the soak](#7-long-running-the-soak)).
- MCP SDK: `@modelcontextprotocol/server` and `@modelcontextprotocol/client` 2.5.0
- `kern.ipc.somaxconn` (listen backlog): 128
- Open-file limit: soft 1,048,576 and hard unlimited for the daemon in every run but two. `fd-limit` sets the soft and the hard limit to 256 (`ulimit -n`). `fd-soft-limit` sets the soft limit alone to 256 (`ulimit -S -n`), as launchd's default does (`launchctl limit maxfiles` prints 256 and unlimited). Linux was not measured.

The load generator ran on the same machine, in one to eight client processes; the "Clients CPU" it used is in each run's `result.json`, and it never starved the daemon: it used at most 137% CPU, under 1.4 of the ten cores. Other sessions ran on the machine throughout, at a load average of 7 to 16 on its 10 cores, so the runs near saturation swing with it ([the attribution below](#did-131-or-154-slow-the-daemon)); the daemon's CPU is measured for its own process.

## How to repeat it

`bun run load-test --help` documents every parameter. The script builds `dist/ripple` from the checkout (or takes `--binary`), starts `ripple serve` on a free port with its own data directory, registers the agents through the operator API, and drives them with MCP SDK clients, half pinned to the 2026-07-28 era and half to 2025-06-18 by default. Each 2026-era client opens a `subscriptions/listen` stream, as real harnesses do. `--history` writes the seeded messages straight into the store's `messages` table while the daemon is stopped, before it starts, and refuses a store version it was not written for. Results go to `dist/load-test/<run>/`: `summary.md`, and per run `result.json`, `samples.json` (RSS, CPU, file descriptors, store and WAL size every second), the daemon's log and its store.

The runs of this report, in order:

| Run | Command |
| --- | --- |
| steady | `bun run load-test --scenario steady` (10, 50, 100, 250 and 500 agents, 0.5 messages a second each, 60 s) |
| steady-rate2 | `bun run load-test --scenario steady --agents 100 --rate 2 --duration 30` |
| steady-rate5 | `bun run load-test --scenario steady --agents 100 --rate 5 --duration 30` |
| steady-rate10 | `bun run load-test --scenario steady --agents 100 --rate 10 --duration 30` |
| steady-rate20 | `bun run load-test --scenario steady --agents 100 --rate 20 --duration 30` |
| steady-1000 | `bun run load-test --scenario steady --agents 1000 --duration 60` |
| fan-in | `bun run load-test --scenario fan-in` (50 and 200 agents) |
| fan-out | `bun run load-test --scenario fan-out` (50, 200 and 500 agents) |
| wait-storm | `bun run load-test --scenario wait-storm` (500 agents) |
| retries | `bun run load-test --scenario retries` (50 agents) |
| large-bodies | `bun run load-test --scenario large-bodies` (bodies of 19,990 and 4,700 characters) |
| history-before | `bun run load-test --scenario steady --agents 20 --rate 2 --duration 30 --history 20000 --binary <ripple 0.2.0>` |
| history-after | `bun run load-test --scenario steady --agents 20 --rate 2 --duration 30 --history 20000` |
| fd-limit | `bun run load-test --scenario steady --agents 500 --duration 30 --fd-limit 256` (soft and hard limit) |
| fd-soft-limit | `bun run load-test --scenario steady --agents 500 --duration 30 --fd-soft-limit 256` (soft limit alone) |
| harnesses | `bun run load-test --scenario harnesses` (100 synthetic agents, plus Claude Code and OpenCode) |
| soak 0.2.0 | `bun run load-test --scenario soak --binary <ripple 0.2.0>` (100 agents, 0.5 messages a second each, 31 minutes) |
| soak fixed | `bun run load-test --scenario soak` |

## What the tables mean

- **Rate:** messages each sending agent sends a second. A question is answered with a `reply`; everything received is acknowledged.
- **send/s, reply/s, ack/s, wait/s:** calls completed during the load, from the first wait to the moment sending stopped, a second. Latencies cover the same calls. Agents take their messages with `wait`, which returns them; only `large-bodies` calls `read`, at 0.5 to 0.9 calls a second.
- **Delivery:** from the moment `send` was called to the moment the recipient's `wait` returned the message, in ms. The SDK's own overhead on both sides is included.
- **send:** the latency of the `send` call itself.
- **CPU:** the daemon's process; 100% is one core. The average covers the load alone, not the connections before it or the drain after it; the peak covers the whole run. The peaks were measured before a fix to the sampler, which stamped a sample after `lsof` had run instead of when `ps` read the CPU time: they may read up to about 5 points high.
- **Not delivered:** messages still not returned to their recipient when the run ended, from the store and the clients' records. Every non-zero count is classified under [Errors and messages not delivered](#errors-and-messages-not-delivered); none is a lost message.
- **Dup:** a message returned twice, or an idempotency key stored twice. **Stuck:** a wait that did not end within its timeout plus 10 s.

## Numbers per scenario

### 1. Steady load

Every agent waits in a loop and sends notes, questions and results to random peers.

| Agents | Rate | send/s | reply/s | ack/s | wait/s | Delivery p50 / p95 / p99 ms | send p50 / p95 / p99 ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 0.5 | 5.7 | 1.9 | 5.7 | 7.6 | 2.2 / 8.2 / 13.5 | 2.2 / 8.1 / 12.6 |
| 50 | 0.5 | 25.1 | 8.3 | 25.1 | 33.5 | 1.7 / 5.5 / 11.3 | 1.6 / 5.3 / 12.5 |
| 100 | 0.5 | 49.3 | 16.4 | 49.3 | 65.7 | 1.6 / 4.3 / 8.9 | 1.6 / 4.3 / 9.0 |
| 250 | 0.5 | 126 | 42.1 | 126 | 168 | 1.6 / 6.5 / 12.3 | 1.5 / 6.6 / 12.4 |
| 500 | 0.5 | 252 | 83.9 | 252 | 336 | 1.5 / 8.9 / 22.8 | 1.4 / 8.9 / 23.2 |
| 1,000 | 0.5 | 494 | 164 | 487 | 649 | 94.4 / 469 / 825 | 90.4 / 382 / 587 |
| 100 | 2 | 204 | 68.1 | 204 | 272 | 1.5 / 7.0 / 14.4 | 1.5 / 6.9 / 13.8 |
| 100 | 5 | 502 | 167 | 500 | 667 | 2.5 / 19.6 / 46.0 | 2.4 / 17.9 / 39.3 |
| 100 | 10 | 703 | 233 | 524 | 636 | 138 / 271 / 348 | 102 / 155 / 216 |
| 100 | 20 | 786 | 261 | 526 | 622 | 178 / 295 / 360 | 118 / 158 / 214 |

| Agents | Rate | CPU avg / peak % | RSS peak MB | FDs peak | Store MB | WAL peak MB | Errors | Not delivered / dup / stuck | Stop |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 10 | 0.5 | 3 / 15 | 90 | 34 | 0.3 | 3.9 | 0 | 0 / 0 / 0 | exit 0, 15 ms |
| 50 | 0.5 | 8 / 27 | 94 | 101 | 1.3 | 3.9 | 0 | 0 / 0 / 0 | exit 0, 15 ms |
| 100 | 0.5 | 13 / 40 | 125 | 180 | 2.4 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 18 ms |
| 250 | 0.5 | 30 / 64 | 201 | 415 | 6.1 | 3.9 | 0 | 0 / 0 / 0 | exit 0, 42 ms |
| 500 | 0.5 | 49 / 85 | 211 | 825 | 12.4 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 43 ms |
| 1,000 | 0.5 | 86 / 102 | 269 | 2,127 | 23.5 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 68 ms |
| 100 | 2 | 42 / 69 | 146 | 200 | 4.9 | 3.9 | 0 | 0 / 0 / 0 | exit 0, 16 ms |
| 100 | 5 | 74 / 89 | 171 | 241 | 12.1 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 22 ms |
| 100 | 10 | 85 / 104 | 269 | 362 | 16.4 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 35 ms |
| 100 | 20 | 83 / 105 | 177 | 390 | 18.6 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 21 ms |

- Every run is correct: nothing lost, duplicated or stuck, no error, and every stop graceful.
- Rates 10 and 20 asked for 1,000 and 2,000 sends a second and got 703 and 786: the daemon was at its ceiling (see [Where it breaks](#where-it-breaks-and-why)). The daemon's average stays under 100% at saturation because its one thread also waits for each commit to reach the disk.
- Each connected agent costs something even when idle: 1,000 agents at 494 sends a second use 86% CPU and are saturated, where 100 agents at 502 sends a second use 74% and are not. Memory and descriptors grow with the agents, not the rate: about 0.2 MB of RSS per agent at 500 and above, and 1.6 file descriptors per agent at 500 (at 1,000, saturated, 2.1: connections pile up behind the queue).
- The 10-agent run is slower at the median than the larger ones. It is not a queue: the daemon used 3% CPU. Its cause was not measured.

### 2. Fan-in

One coordinator; every other agent sends it questions and results and waits for the answers.

| Agents | send/s | reply/s | ack/s | Delivery p50 / p95 / p99 ms | Answer round trip p50 / p95 / p99 ms | CPU avg / peak % | RSS MB | FDs | Errors | Not delivered / dup / stuck |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 24.4 | 12.4 | 24.4 | 1.7 / 6.3 / 10.9 | 3.4 / 10.1 / 16.5 | 9 / 26 | 103 | 101 | 0 | 0 / 0 / 0 |
| 200 | 99.7 | 50.6 | 98.7 | 1.5 / 5.4 / 10.2 | 2.9 / 9.8 / 14.8 | 24 / 66 | 151 | 336 | 0 | 0 / 0 / 0 |

One coordinator keeps up with 200 builders: a `wait` returns up to five messages at once (2,112 characters), and the question-to-answer round trip stays under 20 ms at p99.

### 3. Fan-out

One coordinator hands a note to every builder at once, and each answers with a result; repeated for 60 s.

| Builders | send/s | reply/s | Delivery p50 / p95 / p99 ms | Round: sending / until the last result ms (median) | CPU avg / peak % | RSS MB | FDs | Errors | Not delivered / dup / stuck |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 45.0 | 45.0 | 36.6 / 64.6 / 81.1 | 39 / 76 | 8 / 38 | 143 | 147 | 0 | 0 / 0 / 0 |
| 200 | 151 | 151 | 145 / 241 / 264 | 200 / 312 | 22 / 82 | 194 | 651 | 0 | 0 / 0 / 0 |
| 500 | 262 | 262 | 405 / 704 / 809 | 620 / 859 | 41 / 85 | 255 | 1,339 | 0 | 0 / 0 / 0 |

A round costs about 1.2 to 1.7 ms per builder, close to linearly: the coordinator's sends queue behind each other in the one-at-a-time transaction, so the last builder hears last. The delivery latency here is that queue, not a slow wake. The coordinator's `wait` returns ten results at a time (4,367 characters), and `unread_left` tells it how many more wait.

### 4. Wait storm

500 agents on one daemon, through the phases below; then, on a daemon of its own, a SIGTERM under steady load.

| Phase | What happened |
| --- | --- |
| 1,000 TCP connections at once | All 1,000 connected: p50 32 ms, p99 104 ms, max 131 ms. None refused despite a listen backlog of 128. |
| Every agent holds a wait, then one burst ends them all | 500 waits held with 100 MB of RSS and 775 descriptors. The burst of 500 notes took 675 ms to send; deliveries p50 311 ms, p99 672 ms (the sends' own queue, as in fan-out). |
| Waits cancelled after 0.2 to 2 s, under load, for 20 s | 7,247 cancels: 3,534 from 2026-era clients and 3,713 from 2025-era ones. Descriptors rose to 3,699 (read when the phase ended; the table below shows a lower peak, 3,321, because the 1-second sampler missed it) and RSS to 308 MB; see [the cost of 2025-era cancels](#the-cost-of-2025-era-cancels). |
| A client process killed mid-wait | 64 agents' client died; a note to each was sent; a fresh process for the same agents found all 64. No message was taken by a dead client's wait. |
| Tokens rotated (43) and agents removed (43) while waiting | All 86 waits ended with `token_invalid`, p50 54 ms and max 104 ms after the operator's call. |
| `subscriptions/listen` past the SDK's limit | 805 more streams opened, then 295 were refused with "Subscription limit reached": the SDK's `maxSubscriptions` of 1,024. A `send` after the limit was stored and delivered. |
| SIGTERM under steady load (own daemon) | Exit 0 in 42 ms, with every receipt a client got in the store and nothing unread; a restart found all 500 agents. |

| Run | send/s | ack/s | Delivery p50 / p95 / p99 ms | CPU avg / peak % | RSS peak MB | FDs peak | Errors | Not delivered / dup / stuck | Stop |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| Phases | 89.4 | 64.1 | 2.0 / 531 / 660 | 28 / 64 | 388 | 3,321 | `token_invalid` 86 | 777 / 0 / 0 | **exit 1, 140 ms** |
| SIGTERM under load | 246 | 246 | 2.0 / 9.5 / 23.2 | 58 / 72 | 181 | 809 | transport `ECONNREFUSED` 11 | 0 / 0 / 0 | exit 0, 42 ms |

The phases' load is the hold, the burst and the cancels, until sending stops; the connections run before it and the later phases after it.

The phases' daemon ended with exit 1 and 745 lines of `RangeError: Maximum call stack size exceeded`: more than 2,000 waits were still held when it was told to stop, most of them 2025-era waits running on after their cancel. That is [the stop crash](#the-stop-crash-145).

### 5. Retries

Each of 50 agents sent 20 keys, each six times at once, alternating its own session and one of the other era; every fifth key had one copy with another body.

| Keys | Copies sent | Stored once | Stored twice or more | Ids per key | send/s | send p50 / p95 / p99 ms | Errors |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1,000 | 6,000 | 1,000 | 0 | 1 | 2,320 | 80.0 / 138 / 282 | `idempotency_key_conflict` 264 |

Every key is stored exactly once, and every copy that matched got the same id. The 264 conflicts are the copies whose body differed from the one stored first: 184 keys stored the original body first and refused the changed copy (184 refusals), and 16 stored the changed copy first and refused the five originals (80). The store holds exactly 16 changed bodies.

### 6. Large bodies

20 agents send bodies of 19,990 or 4,700 characters to one coordinator, which starts waiting only halfway through the run, so that a backlog fills its batches.

| Body | send/s | read/s | Delivery p50 / p95 / p99 ms | Largest batch | Over budget | Empty batch with unread | CPU avg / peak % | RSS MB | Store MB | Errors |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 19,990 | 4.0 | 0.9 | 2.7 / 26,136 / 27,891 | 2 messages, 40,478 characters | 0 | 0 | 2 / 27 | 109 | 7.0 | 0 |
| 4,700 | 3.6 | 0.4 | 7.3 / 27,027 / 28,888 | 10 messages, 49,235 characters | 0 | 0 | 2 / 16 | 91 | 1.6 | 0 |

Every `read` and `wait` batch stayed within the 50,000-character budget, and none came back empty while messages were unread. The p95 of 26 to 27 s is the backlog the run builds on purpose; the median is the live delivery.

### 7. Long running: the soak

100 agents at 0.5 messages a second each for 31 minutes, once on 0.2.0 and once on the fixed binary. Both soaks ran before this report's last review and were not repeated: their point is CPU, memory and descriptors over time. The 0.2.0 soak ran on the release binary with an earlier version of the script; the fixed soak on this branch's index migration over `main` 6a40c28, before #131 and #154, with the script as it was before the review fixed how throughput and CPU are windowed. Recomputed over the load window from their samples, their CPU averages do not change (40% and 13%). One row a few minutes apart: CPU over the minute before, then RSS, file descriptors, store and WAL at that minute.

| Minute | 0.2.0: CPU % | RSS MB | FDs | Store MB | WAL MB | Fixed: CPU % | RSS MB | FDs | Store MB | WAL MB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 18 | 147 | 181 | 2.4 | 2.9 | 14 | 122 | 165 | 2.4 | 3.3 |
| 3 | 17 | 159 | 181 | 7.2 | 3.9 | 13 | 112 | 177 | 7.1 | 2.9 |
| 6 | 23 | 130 | 168 | 14.2 | 3.9 | 14 | 123 | 177 | 14.3 | 1.9 |
| 9 | 25 | 155 | 170 | 21.4 | 1.1 | 13 | 115 | 169 | 21.6 | 3.4 |
| 12 | 29 | 158 | 171 | 28.6 | 2.9 | 13 | 117 | 170 | 28.9 | 4.0 |
| 15 | 35 | 125 | 171 | 35.9 | 3.1 | 14 | 121 | 183 | 36.1 | 2.6 |
| 18 | 41 | 129 | 171 | 43.3 | 3.5 | 13 | 121 | 184 | 43.2 | 3.3 |
| 21 | 47 | 129 | 242 | 50.5 | 0.0 | 13 | 122 | 175 | 50.7 | 1.4 |
| 24 | 53 | 133 | 200 | 57.7 | 1.2 | 12 | 125 | 170 | 58.0 | 1.3 |
| 27 | 61 | 146 | 178 | 64.9 | 0.1 | 13 | 112 | 171 | 65.0 | 3.5 |
| 30 | 68 | 147 | 207 | 72.0 | 1.2 | 14 | 118 | 169 | 72.2 | 1.7 |

| Binary | send/s | reply/s | ack/s | Delivery p50 / p95 / p99 ms | CPU avg / peak % | RSS peak MB | FDs peak | Store MB | WAL peak MB | Errors | Not delivered / dup / stuck | Stop |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 0.2.0 | 49.9 | 16.6 | 49.9 | 4.7 / 22.8 / 51.1 | 40 / 79 | 163 | 242 | 74.3 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 26 ms |
| fixed | 50.0 | 16.7 | 50.0 | 1.7 / 8.5 / 19.3 | 13 / 40 | 138 | 184 | 74.6 | 4.0 | 0 | 0 / 0 / 0 | exit 0, 54 ms |

- Neither binary leaks: RSS and file descriptors stay flat over 31 minutes, and the store grows by about 2.4 MB a minute while the WAL stays under 4 MB.
- On 0.2.0 the CPU climbs from 18% to 68% at constant load, because every `wait` walks the agent's growing history ([#130](#130-every-wait-walked-the-agents-whole-history-fixed)). On the fixed binary it stays at 12 to 14% from the first minute to the last.
- The 0.2.0 soak's script measured the delivery the same way under another name.

### 8. Real harnesses

A coordinator in Claude Code 2.1.345 and a builder in OpenCode 2.4.1 (model `github-copilot/claude-sonnet-5.5`), both real headless sessions, exchanged a question, its answer and a note through the daemon while 100 synthetic agents ran the steady load beside them (55 sends a second).

- Each of the three messages was read within a millisecond of being sent: the agents' `wait` returned at once.
- The coordinator's session took 13.6 s and the builder's 16.5 s, both exit 0, each with two `wait` calls.
- The builder made one refused call: `reply` without its `message` argument, refused with `invalid_argument`, which it corrected on the next call. That is the model's mistake, not the load's; the same builder made it in an earlier run.
- The synthetic load beside them was unchanged: delivery p50 1.8 ms, p99 11.9 ms, 17% CPU, no error.

The raw transcripts are not published.

## The queue behind the one-at-a-time transaction

ADR 0012 runs every use case in one transaction at a time, in arrival order, on the daemon's one SQLite connection. The script does not time that queue directly, and this change adds no timing code to the product. It is derived two ways.

**Call latency under load minus the latency of a daemon with nothing queued.** The reference is the `send` latency at 100 agents and 50 sends a second (p50 1.6 ms, p99 9.0 ms), where the daemon is at 13% CPU.

| Load | send/s | send p50 / p99 ms | Queue at p50 / p99, derived |
| --- | ---: | ---: | ---: |
| 100 agents, rate 2 | 204 | 1.5 / 13.8 | none / about 5 ms |
| 100 agents, rate 5 | 502 | 2.4 / 39.3 | about 1 ms / about 30 ms |
| 1,000 agents, rate 0.5 | 494 | 90.4 / 587 | about 89 ms / about 578 ms |
| 100 agents, rate 10 | 703 | 102 / 216 | about 100 ms / about 207 ms |
| 100 agents, rate 20 | 786 | 118 / 214 | about 116 ms / about 205 ms |

**Where the daemon's time goes.** A CPU profile of the daemon (`bun --cpu-prof-md`, run from source on `main` before #131 and #154) at 100 agents and 507 sends a second: of the samples where its thread was busy, 51% are inside SQLite's statement execution, and 42% are the `commit` statement alone. The store runs with `synchronous = full` in WAL mode, so each commit waits for the WAL to reach the disk, and bun:sqlite is synchronous: the thread waits with it. Validation of the MCP messages (zod) takes about 12%, the rest is the SDK's request handling and Ripple's own code. At about 1,900 transactions a second that is some 0.2 ms of commit per transaction, and every other request waits behind it.

So up to about 500 sends a second from 100 agents the queue is not visible at the median and adds tens of ms at p99. Past that, or with 1,000 agents at the same rate, the daemon's one thread is saturated and every call waits about 90 to 120 ms. Commits are the largest share, which is what [transaction batching](#tunings-worth-exposing) would cut.

### Did #131 or #154 slow the daemon?

The first run of 1,000 agents, before #131 and #154 reached `main`, gave a delivery p50 of 6 ms; the same run on this report's binary gave 94 ms. #131 runs a transaction on every authenticated request, so it was the suspect. Interleaved over the same ten minutes, on the busy machine, three builds that differ only by those changes, each with this report's indexes, `steady --agents 1000 --duration 60` three times each:

| Build | Delivery p50 ms, three runs | send/s, three runs | CPU avg % |
| --- | --- | --- | ---: |
| `main` 6a40c28 (before #131) | 34, 337, 442 | 497, 480, 477 | 83 to 84 |
| `main` 2fd6535 (#131) | 233, 21, 85 | 479, 494, 494 | 82 to 85 |
| `main` 2b7a5df (#131 and #154) | 249, 189, 281 | 474, 493, 480 | 82 to 85 |

The three ranges overlap, so neither change moves it measurably: at 1,000 agents and 500 sends a second the daemon is saturated, and how far behind it falls depends on the CPU the rest of the machine leaves it. `main` without the indexes (8a97133, 2fd6535 and 2b7a5df, twice each, fresh stores) gave p50 283 to 836 ms in the same hour. The quiet machine of the first run is the difference.

## WAL and checkpoints

The WAL never grew past 4.0 MB in any run, the 31-minute soaks included, while the store grew to 74 MB and the history runs held 265 MB. SQLite checkpoints automatically when the WAL reaches 1,000 pages (`wal_autocheckpoint`, 4 KiB pages: about 4 MB). The daemon is the store's only connection and holds it in exclusive locking mode ([ADR 0012](../../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md)), so no reader keeps an old snapshot and every checkpoint completes. The next write then starts the WAL over from its beginning, and SQLite truncates the file to `journal_size_limit` (32 KiB in the system SQLite Bun uses on macOS), which is why the WAL samples drop to almost nothing between checkpoints. The script does not time individual checkpoints; over the fixed soak, which checkpointed about every 100 seconds, the delivery p99 stayed at 19 ms.

## Errors and messages not delivered

Every non-zero error, not-delivered, duplicated or stuck count of the tables, and what it is. None is lost: every message every client was told was stored is in the store.

| Run | Count | What it is | Evidence |
| --- | --- | --- | --- |
| wait-storm, phases | 776 messages read but not returned, to 2025-era agents | The documented behaviour of 2025-era cancels: a 2025-era client cancels with `notifications/cancelled`, which the SDK's stateless server for that era cannot tie to the running call, so the wait runs on, takes the next messages and answers a request nobody reads any more. The messages stay open (`read`, not acknowledged) and the agent's `inbox` lists them: the at-least-once promise of [ADR 0004](../../adr/0004-messages-stay-open-until-acknowledged.md), where a response can be lost after its commit. | In the store all 776 are `read` and unacknowledged, all read within 18.3 s, inside the 20 s of the cancel phase, and every recipient is a 2025-era agent (260 of them agents whose client was later killed, or whose token was later rotated or removed). |
| wait-storm, phases | 1 message read but not returned, to a 2026-era agent | A cancel that came after the wait's commit: the wait took the message and committed, then the client closed the request, so the result was dropped. The message stays open, as with any result lost after its commit. | `read_at` is 1 ms after `sent_at` (the wait was woken by that send), during the cancel phase, where each 2026-era wait was cancelled every 0.2 to 2 s. |
| wait-storm, phases | 86 `token_invalid` | Expected: the 43 rotated and 43 removed agents' waits ending as the overview specifies. | One per rotated or removed agent, each within 104 ms. |
| wait-storm, phases | exit 1 | A correctness bug: [the stop crash](#the-stop-crash-145). | 745 `RangeError` lines in the daemon's log. |
| wait-storm, SIGTERM | 11 transport `ECONNREFUSED` | Imposed by the run: sends the clients made after the daemon had stopped. | The daemon exited 0 with every receipt in the store. |
| retries | 264 `idempotency_key_conflict` | Expected: copies with another body than the one stored. | 184 + 16 × 5 = 264; 16 changed bodies in the store. |
| fd-limit | 5,850 transport `ECONNRESET`, 179 failed connects | Imposed by the run: the daemon had 256 descriptors for 500 agents, so Bun closed new sockets as soon as it accepted them. The daemon logged nothing. The 179 agents that never connected also tried to send, and the script of this run counted none of those sends; it counts them since, as `send:not connected`. | Descriptors pinned at 256 for the whole run. |
| fd-limit | 90 messages never delivered | Imposed by the run: their recipients never got a connection to wait on. They are still `unread` in the store, and nothing was taken. | 90 `unread`, 15 acknowledged and 1 read: all the store holds. |
| harnesses | 1 `invalid_argument` | The builder model's own mistake, corrected on its next call. | The session's tool result, counted in its transcript. |

No `internal_error`, no duplicate, and no stuck wait appeared in any run.

## Where it breaks and why

In the order a user meets them.

### Transaction queueing: the one thread at about 700 to 800 sends a second

The daemon runs on one thread and every use case runs in one transaction at a time. At 100 agents and rate 10, 1,000 sends a second asked gave 703, with the daemon saturated and the delivery median at 138 ms; at rate 20, 786 sends a second, about 2,200 tool calls. Up to about 500 sends a second from 100 agents it holds (74% CPU, delivery p50 2.5 ms). Agents cost something even idle: 1,000 agents at 494 sends a second are saturated, at a delivery p50 of 94 ms. On a quiet machine the same run gave 6 ms ([above](#did-131-or-154-slow-the-daemon)): it sits at the edge. A few dozen agents, which send a message every few seconds each, use a few percent of this ceiling.

### The SDK's `maxSubscriptions`: 1,024 listen streams

Ripple registers its tools with the SDK, which then advertises `tools.listChanged`, and a 2026-era client that subscribes to that change holds one `subscriptions/listen` stream for its session. The SDK refuses streams past `maxSubscriptions`, 1,024 by default: the wait storm opened streams until 295 were refused with "Subscription limit reached". The tools still work for a refused client: a `send` after the limit was stored and delivered. The limit is reached at about 1,000 2026-era sessions, after the one-thread ceiling for agents that send as often as these do.

### The stop crash (#145, fixed)

A SIGTERM while more than about 2,000 waits are held stops the daemon with exit 1 and one `RangeError: Maximum call stack size exceeded` per wait past about 2,008, where [ADR 0013](../../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md) requires a graceful stop. Reduced to an end-to-end test (in the issue) whose waits are spread over client processes of 250, since Bun's fetch holds at most 256 requests per process: 2,000 2026-era waits stop cleanly, and 2,250, 2,500, 3,000 and 5,000 give 242, 492, 992 and 2,992 `RangeError` lines, the same on every run. 5,000 2025-era waits give 4,446 and the daemon is still running 30 s after the SIGTERM. In process, the use case and the real news signal end 20,000 waits without an overflow, so it happens above them, in the SDK's request handling or Bun's response path; the traces hold only native frames. The test stays out of the suite: it needs thousands of connections, and the threshold depends on the platform's stack size. Committed messages are safe: SQLite commits each transaction before its answer, and the store after the crash held every message. It does not block v0.1: a few dozen agents hold a few dozen waits, and the stop under steady load with 500 agents exited 0.

The cause, found with the fix: the stop ended every held wait in one synchronous loop, so every answer completed in one microtask drain, and Bun 1.4.5 nests a native frame for each response that completes there once its handler yielded to the event loop before reading the request body through a stream reader. The daemon yields there, hashing the token with `crypto.subtle.digest` before the SDK reads the body. Reduced to plain `Bun.serve` (yield, read the body by reader, hold, end every request at once), it overflows the same way (491 `RangeError` lines at 2,500 requests); with no yield (3,000 requests) or with `request.text()` instead of the reader (2,500), every request ends cleanly. The fix ends each wait in its own turn of the event loop. Measured on the fix's branch (after 0.6.1, the Apple M1 Pro above, Bun 1.4.5) with the issue's end-to-end test, run alone: 5,000 held waits (5,000 established connections, counted with `lsof`) stop with exit 0 and no `RangeError`, for each era.

### Memory

RSS grows with connected agents, not with messages or time: 90 MB at 10 agents, 211 MB at 500, 269 MB at 1,000, and flat over the 31-minute soak. The one exception is 2025-era cancels, below. Memory is not a limit at these sizes.

### The macOS listen backlog

`kern.ipc.somaxconn` is 128. 1,000 connections opened at once all succeeded, the slowest in 131 ms: Bun accepts fast enough that the backlog never overflowed. Harnesses that all start together are not a problem.

### The cost of 2025-era cancels

A 2025-era client cancels with `notifications/cancelled`, which the SDK's stateless server for that era cannot tie to the running call, so the wait runs on until news or its timeout (documented in the overview's `wait` path). Each such wait keeps its socket and memory: under 3,713 cancels in 20 s the daemon's descriptors went from 775 to 3,699 and its RSS from 100 MB to 308 MB, and those waits took 776 messages that no client read (they stay open). A harness that cancels a wait once in a while costs one wait until its timeout; one that cancels in a loop multiplies them. 2026-era cancels cost nothing.

### The open-file limit: only a hard limit binds

Bun raises the daemon's soft open-file limit to the hard limit when it starts. launchd's default is a soft limit of 256 and no hard limit, so it does not bind the daemon: `fd-soft-limit`, 500 agents under a soft limit of 256, ran with 813 descriptors, no error and nothing undelivered (delivery p50 2.1 ms, p99 21.5 ms). A hard limit binds. The daemon holds about 1.6 file descriptors per connected agent up to 500 agents (34 at 10 agents, 825 at 500, 2,127 at 1,000 under saturation): its socket for the held `wait`, and for 2026-era agents the socket of their `subscriptions/listen` stream. At a hard limit of 256 it runs out at about 150 agents of this mix. `fd-limit` shows what happens then: new connections are closed as soon as they are accepted (`ECONNRESET` in the clients), nothing is logged, and the messages for the agents that cannot connect wait unread in the store. Linux was not measured.

### #130: every wait walked the agent's whole history (fixed)

Every `wait` read the store with queries that walked everything the agent ever sent or received, since nothing is deleted ([ADR 0004](../../adr/0004-messages-stay-open-until-acknowledged.md)). The fix, the index migration, adds partial indexes that hold only the unread messages, the open messages, the pending questions and the untold abandonments.

| Binary | Store | send/s asked / got | Delivery p50 / p95 / p99 ms | send p50 ms | CPU avg % |
| --- | --- | --- | ---: | ---: | ---: |
| 0.2.0 | 20 agents, 20,000 messages of history each (265 MB) | 40 / 13.4 | 2,054 / 3,779 / 4,293 | 1,445 | 98 |
| fixed | the same | 40 / 39.8 | 1.9 / 6.1 / 13.7 | 1.8 | 12 |

The 0.2.0 soak shows the same bug without a seeded history: at constant load its CPU climbed from 18% to 68% over 30 minutes as the store grew to 74 MB. The fixed binary held 12 to 14% CPU over the same 31 minutes.

## Tunings worth exposing

Proposed, not built; each with the measurement behind it.

- **`maxSubscriptions`.** 1,024 listen streams is about 1,000 2026-era sessions; a daemon with more would hit it. Exposing the SDK's option as a `ripple serve` flag costs nothing; its default can stay.
- **The WAL checkpoint.** The automatic checkpoint at 1,000 pages kept the WAL at 4 MB through every run, and the fixed soak, checkpointing about every 100 seconds, kept a delivery p99 of 19 ms. Nothing to tune today; a setting would matter only for much larger bodies or rates.
- **Transaction batching.** The `commit` is 42% of the daemon's busy time at 507 sends a second, and the thread saturates at about 700 to 800. Committing the queued transactions of a few milliseconds together (group commit) would pay one WAL sync for many, and raise the ceiling, at the cost of each call waiting for its batch.
