---
title: Limits
description: How many agents and messages one daemon serves, measured, and what breaks first.
sidebar:
  order: 4
---

One `ripple serve` daemon serves every agent on its machine. These numbers were measured on an Apple M1 Pro (10 cores, macOS 26.5) with Ripple as of `main` after 0.2.0 and the fix for [#130](https://github.com/ivanzamarro/ripple/issues/130), on a machine that other work kept busy. Half the agents were 2026-era clients, of the 2026-07-28 protocol, and half 2025-era clients, of the `initialize` era (2025-06-18 and later) that [the tools page](/ripple/reference/tools/) describes. The [load test report](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/load-test) has every run, its command and how to repeat it.

## The measured envelope

Comfortable means a delivery p99 under 50 ms.

| | Measured | Comfortable | Per agent |
| --- | --- | --- | --- |
| Connected agents | 1,000 with no error and no lost message | 500 | |
| Messages | 700 to 800 sends a second at saturation | 500 sends a second from 100 agents | |
| Delivery, `send` until the recipient's [`wait`](/ripple/reference/tools/#wait) returns | p50 1.5 ms, p99 23 ms at 500 agents and 250 sends a second | | |
| Memory | 90 MB at 10 agents, 211 MB at 500, 269 MB at 1,000 | | about 0.2 MB |
| File descriptors | 34 at 10 agents, 825 at 500, 2,127 at 1,000 | | about 1.6, up to 500 agents |
| Store | about 2.4 MB a minute at 50 sends a second; the WAL about 4 MB at most | | |

A few dozen agents use a few percent of this. Since 0.3.0, nothing in the envelope depends on how long the daemon has run or how large the store has grown: a 31-minute soak held its CPU, memory and descriptors flat. In 0.2.0 every `wait` reads the agent's whole history, so the daemon slows as the store grows ([#130](https://github.com/ivanzamarro/ripple/issues/130)).

At about 700 to 800 sends a second, some 2,100 tool calls a second, the daemon's one thread is saturated and every call waits behind the others: the delivery median climbs past 100 ms. 1,000 agents sending 500 messages a second sit at that edge: 6 ms at the median on a quiet machine, and from 21 to 442 ms across runs on a busy one. Nothing is lost; everything is slower.

## Bodies and batches

Under load with bodies of 19,990 characters, every `read` and `wait` batch stayed within the budget [`read`](/ripple/reference/tools/#read) describes, two messages at a time; with bodies of 4,700 characters, ten.

## Open files

Each connected agent holds about 1.6 file descriptors: the socket of its waiting `wait`, and for a 2026-era client the socket of its notification stream. The daemon raises its soft open-file limit to the hard limit when it starts, so launchd's default soft limit of 256 does not bind it: 500 agents under a soft limit of 256 ran with 813 descriptors and no error. Only a hard limit binds. At a hard limit of 256 the daemon serves about 150 agents.

Since 0.7.0. At 90% of that limit the daemon writes one line on stderr, naming the count and the limit, at most once a minute: see [`ripple serve`](/ripple/reference/cli/#ripple-serve). It keeps writing it at the limit.

Past the limit the daemon closes each new connection as soon as it accepts it, so the harnesses see connection resets, and messages for the agents that cannot connect stay unread until they can.

## Notification streams

A 2026-era client may hold one `subscriptions/listen` stream per session. The MCP SDK refuses streams past 1,024, so a daemon refuses them at about 1,000 2026-era sessions. A refused client's tools still work.

## Cancelled waits of older clients

A `wait` cancelled by a 2025-era client runs on until news or its timeout, as [`wait`](/ripple/reference/tools/#wait) describes. Until then it holds a socket and memory. Under 3,713 such cancels in 20 seconds, the daemon's file descriptors rose from 775 to 3,699 and its memory from 100 to 308 MB. A 2026-era client's cancel ends its wait at once and costs nothing.

## Stopping with thousands of waits held

Since 0.7.0. A stop with 5,000 waits held exits `0`, with no `RangeError` in the daemon's log, for both 2026-era and 2025-era clients. Before 0.7.0, a stop with more than about 2,000 waits held could exit `1` or keep running ([#145](https://github.com/ivanzamarro/ripple/issues/145)). Every message sent before the stop is in the store. The [load test report](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/load-test) has the runs and how to repeat them.

## Command hooks at once

Since 0.8.1. A daemon runs at most 32 command hooks at once, gate hooks and audit hooks alike. A run past that waits for a slot, the oldest waiting run first. Its wait counts against its own [`timeout_ms`](/ripple/reference/configuration-file/#timeout_ms). A run whose timeout passes while it waits fails as a timeout, so its [`on_failure`](/ripple/reference/configuration-file/#on_failure) decides, and it starts no program. A stop ends the waiting runs too, as hooks that did not start.

## `ripple call`

Since 0.8.0. [`ripple call`](/ripple/reference/cli/#ripple-call) waits for the daemon's answer for at most:
- [`news`](/ripple/reference/tools/#news): no limit. The daemon holds it until news.
- [`wait`](/ripple/reference/tools/#wait): its `timeout_seconds` plus 10 seconds, when that is a whole number from `0` to `600`, else 60 seconds (the default 50, plus 10).
- every other tool: 10 seconds, the [operator-request limit](#operator-requests).

Past it, the command exits `3` with `The Ripple daemon at http://127.0.0.1:<port> did not answer within <n> s. Restart ripple serve.` on stderr. It reads at most 1 MiB of an answer; a longer one exits `1` as an answer without a Ripple body.

## Operator requests

Since 0.7.0. Every operator request of the `ripple` CLI, from `ripple agent`, `ripple inspect`, `ripple watch` and `ripple apply`, waits at most 10 seconds for the daemon. A daemon that accepts a request and never answers it, or never finishes its answer, makes the command exit `3` with the reason on stderr, as [the refusals of the command line](/ripple/reference/cli/#refusals) list. [`ripple watch`](/ripple/reference/cli/#ripple-watch) polls, so each of its requests waits the same way. Ctrl-C still stops it. Since 0.7.0, [`ripple hold`](/ripple/reference/cli/#ripple-hold-list) and [`ripple hook`](/ripple/reference/cli/#ripple-hook-list) wait the same way, except [`ripple hold release`](/ripple/reference/cli/#ripple-hold-release), which waits 60 seconds, since the hooks a release runs may take [45 seconds in all](/ripple/reference/configuration-file/#timeout_ms). A registration or a rotation in [`ripple apply`](/ripple/reference/cli/#ripple-apply) that times out stops as a lost token, with the `--rotate` advice.
