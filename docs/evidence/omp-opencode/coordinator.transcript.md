# Coordinator (OMP)

→ loads the skill `ripple`

→ shell `mcp__ripple_agents --help && mcp__ripple_agents && mcp__ripple_inbox && mcp__ripple_questions`

```text
mcp__ripple_agents — Says which Ripple agent you are and the daemon version, and lists every agent with its status (active or removed).

Usage:
  mcp__ripple_agents [OPTIONS] [@FILE] [-]
  -j, --json <JSON>  Merge one raw JSON object.
  @FILE             Merge a JSON object from FILE, or bind its text to the next argument.
  -                 Same as @FILE, read from stdin.
  -h, --help        Show this help.
{"you":"coordinator","version":"0.1.0","agents":[{"name":"builder","status":"active"},{"name":"coordinator","status":"active"}]}
{"messages":[],"open":0}
{"owed":[],"asked":[]}


[took 10.09s]
```

→ shell `mcp__ripple_send --help`

```text
mcp__ripple_send — Starts a conversation: sends a note, a question or a result to one agent. The receipt means the message is stored, not that the agent read it. To answer or reply to a message you received, use reply.

Usage:
  mcp__ripple_send <to> <kind> <body> [OPTIONS] [@FILE] [-]

Arguments:
  <to> <STRING>  The agent name of the recipient. agents lists them.
  <kind> {note|question|result}  note informs or hands over work, question owes you one answer, result reports the outcome of work with its evidence.
  <body> <STRING>  Plain text, at most 20000 characters. Line breaks are line feeds.

Options:
  --to <STRING>  The agent name of the recipient. agents lists them.  (required)
  --kind {note|question|result}  note informs or hands over work, question owes you one answer, result reports the outcome of work with its evidence.  (required)
  --body <STRING>  Plain text, at most 20000 characters. Line breaks are line feeds.  (required)
  --idempotency-key <STRING>  Your label for this message. Sending again with the same key stores nothing new.
  -j, --json <JSON>  Merge one raw JSON object.
  @FILE             Merge a JSON object from FILE, or bind its text to the next argument
… (105 more characters)
```

→ shell `mcp__ripple_send builder note 'Implement and export `slugify(text: string): string` in `src/slugify.ts`. Requirements: lowercase; words joined by single hyphens; no leading or trailing hyphen; punctuation removed. Add tests in `src/slugify.test.ts` for every rule, then run `bun test` in this workspace. Before deciding how accented letters such as `é` and `ñ` are handled, ask me in this conversation with a Ripple question; do not make that decision until I answer. For any other doubt, choose the simplest option and explain why in your result. After implementation and testing, reply to this handover in this conversation with kind `result`, including files changed and the exact `bun test` command and output.' --idempotency-key slugify-implementation-handover-1`

```text
{"id":"msg_67v4fdf35skrzcx439qp","conversation":"msg_67v4fdf35skrzcx439qp","to":"builder","sent_at":"2026-12-11T11:04:50.181Z","replay":false}


[took 10.04s]
```

→ shell `mcp__ripple_wait --help`

```text
mcp__ripple_wait — Returns your news: your oldest unread messages, as read returns them and now read, the abandoned questions you have not been told about yet, and how many unread messages are left. When you have none, holds the call until news arrives or timeout_seconds pass, then returns empty lists. 0 checks without waiting. Waiting never acknowledges.

Usage:
  mcp__ripple_wait [OPTIONS] [@FILE] [-]

Options:
  --timeout-seconds <INTEGER>  How long to wait for news when there is none, in seconds. 50 by default.
  -j, --json <JSON>  Merge one raw JSON object.
  @FILE             Merge a JSON object from FILE, or bind its text to the next argument.
  -                 Same as @FILE, read from stdin.
  -h, --help        Show this help.


[took 10.04s]
```

→ shell `mcp__ripple_wait`

```text
{"messages":[{"id":"msg_v763rhkvfpev163t4a9p","kind":"question","from":"builder","to":"coordinator","conversation":"msg_67v4fdf35skrzcx439qp","reply_to":"msg_67v4fdf35skrzcx439qp","sent_at":"2026-12-11T11:05:49.749Z","state":"read","question":{"state":"pending"},"body":"How should slugify handle accented letters like é and ñ? Options: (A) transliterate to base letters (é->e, ñ->n) via NFD normalize and strip combining marks; (B) strip them as punctuation; (C) keep them as-is (lowercased). Recommend A."}],"abandoned":[],"unread_left":0}


[took 44.31s]
```

→ shell `mcp__ripple_reply --help`

```text
mcp__ripple_reply — Replies to a message you received: the reply goes to its sender, in its conversation, and acknowledges the message. Use kind answer to answer a question. The receipt means the reply is stored, not that the agent read it.

Usage:
  mcp__ripple_reply <message> <kind> <body> [OPTIONS] [@FILE] [-]

Arguments:
  <message> <STRING>  The id of the message you received and reply to.
  <kind> {note|question|answer|result}  note informs or hands over work, question owes you one answer, answer answers the question you reply to, result reports the outcome of work with its evidence.
  <body> <STRING>  Plain text, at most 20000 characters. Line breaks are line feeds.

Options:
  --message <STRING>  The id of the message you received and reply to.  (required)
  --kind {note|question|answer|result}  note informs or hands over work, question owes you one answer, answer answers the question you reply to, result reports the outcome of work with its evidence.  (required)
  --body <STRING>  Plain text, at most 20000 characters. Line breaks are line feeds.  (required)
  --idempotency-key <STRING>  Your label for this reply. Replying again with the same key stores nothing new.
  -j, -
… (234 more characters)
```

→ shell `mcp__ripple_reply msg_v763rhkvfpev163t4a9p answer 'Use option A: transliterate accented letters to plain ASCII (é → e, ñ → n), e.g. normalize to NFD and remove combining marks. Keep the requested lowercase, punctuation removal, and single-hyphen word joining behavior.' --idempotency-key slugify-accent-policy-answer-1`

```text
{"id":"msg_dakr5dxjnbhv6df2zce8","conversation":"msg_67v4fdf35skrzcx439qp","to":"builder","sent_at":"2026-12-11T11:06:14.559Z","replay":false}


[took 10.03s]
```

→ shell `mcp__ripple_wait`

```text
{"messages":[{"id":"msg_zqpejyr8yz87gj6h748c","kind":"result","from":"builder","to":"coordinator","conversation":"msg_67v4fdf35skrzcx439qp","reply_to":"msg_67v4fdf35skrzcx439qp","sent_at":"2026-12-11T11:06:20.591Z","state":"read","body":"Done. Files: src/slugify.ts (new), src/slugify.test.ts (new). Accents: option A per your answer (NFD + strip combining marks). Simplest choice: punctuation is treated as a separator, so \"It's\" -> \"it-s\" (replace every non-[a-z0-9] run with one hyphen, then trim hyphens).\nCommand: bun test\nOutput:\nbun test v1.4.5\n 5 pass\n 0 fail\n 5 expect() calls\nRan 5 tests across 1 file. [6.00ms]"}],"abandoned":[],"unread_left":0}


[took 10.05s]
```

→ shell `bun test`

```text
bun test v1.4.5 (a7733435c)

 5 pass
 0 fail
 5 expect() calls
Ran 5 tests across 1 file. [7.00ms]


[took 10.06s]
```

→ shell `mcp__ripple_acknowledge --help && mcp__ripple_acknowledge msg_zqpejyr8yz87gj6h748c`

```text
mcp__ripple_acknowledge — Marks messages you received as handled, so they leave your inbox. Acknowledge a message once you have acted on it; reply acknowledges the message it replies to. If one id is not a message you received, nothing is acknowledged. Acknowledging again changes nothing.

Usage:
  mcp__ripple_acknowledge [OPTIONS] [@FILE] [-]

Options:
  --ids <STRING>...  The ids of the messages you handled.  (required)  (repeatable)
  -j, --json <JSON>  Merge one raw JSON object.
  @FILE             Merge a JSON object from FILE, or bind its text to the next argument.
  -                 Same as @FILE, read from stdin.
  -h, --help        Show this help.
mcp__ripple_acknowledge: unexpected argument `msg_zqpejyr8yz87gj6h748c`; every positional is already set
mcp__ripple_acknowledge: run `mcp__ripple_acknowledge --help`


[took 10.06s]

[exit code 2]
```

→ shell `mcp__ripple_acknowledge --ids msg_zqpejyr8yz87gj6h748c`

```text
{"acknowledged":["msg_zqpejyr8yz87gj6h748c"]}


[took 10.08s]
```

→ shell `mcp__ripple_wait --timeout-seconds 0`

```text
{"messages":[],"abandoned":[],"unread_left":0}


[took 10.01s]
```

**coordinator:** I assigned the builder to implement and export `slugify` in `src/slugify.ts`, add rule tests in `src/slugify.test.ts`, and run `bun test`; the builder asked how to handle accented letters, and I answered to transliterate them to plain ASCII (for example, `é` → `e`, `ñ` → `n`). The builder reported changing those two files and treating punctuation as a word separator (`"It's"` → `"it-s"`); I verified the result with `bun test`, which reported **5 pass, 0 fail, 5 expect() calls**, across 1 file, and acknowledged the result.
