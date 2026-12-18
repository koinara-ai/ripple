---
title: Check messages with hooks
description: Refuse, hold and record messages with the hooks of ripple.toml, one of each kind, and see what the sender and the operator see.
sidebar:
  order: 3.5
---

A team needs rules that hold whatever an agent does: a secret must not leave the team, a lead reviews a result before a builder's work counts, and every change to a message leaves a record. This guide sets up one hook of each kind in [`ripple.toml`](/ripple/learn/configuration-as-code/#configuration-file), and shows what each does to a message. It assumes the daemon runs from that file, as [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/) sets it up, and that you know [hooks](/ripple/learn/checking-messages/#hook).

The examples use three agents: `coordinator`, `builder-1` and `partner-1`. Every command and output below comes from a run of the daemon.

## 1. Refuse messages to an outside agent

A built-in hook decides for itself. This table refuses every send to an agent whose name starts with `partner-`, and gives the sender the reason:

```toml
version = 1

[[hook]]
name = "outside"
on = "send"
to = "partner-*"
decide = "refuse"
reason = "No messages leave the team."
```

Check the file, then restart the daemon, since it reads its hooks only when it starts:

```sh
ripple config check
ripple serve --config ripple.toml
```

[`ripple config check`](/ripple/reference/cli/#ripple-config-check) prints `ripple.toml is valid.` for a valid file. [`ripple serve`](/ripple/reference/cli/#ripple-serve) names the hooks of each gate, in the order they run, before it serves:

```text
Send hooks: outside.
Deliver hooks: loop-guard.
```

Now `builder-1` sends to `partner-1`. Ripple refuses the send, and stores nothing:

```json
{"error":{"code":"message_refused","message":"The hook outside refused this message: No messages leave the team. No message was stored. Change the message and send it again, or tell your operator.","hook":"outside","reason":"No messages leave the team.","to":"partner-1"}}
```

The sender sees the hook's name and reason because a `send` hook tells the sender by default. [`tell_sender`](/ripple/reference/configuration-file/#tell_sender) turns that off.

## 2. Check each body with a command hook

A command hook runs a program that you wrote. Ripple gives the program the message as one JSON object on standard input, and reads the decision from the program's exit status and its standard output. This program refuses a body that holds a password, and prints nothing for every other message, which allows it:

`/home/ada/hooks/no-secrets`, made executable with `chmod +x`:

```ts
#!/usr/bin/env bun
// Refuses a message whose body holds a password. Printing nothing allows it.
const event = await Bun.stdin.json();
if (/password=/i.test(event.message.body ?? "")) {
  console.log(JSON.stringify({ decision: "refuse", reason: "The body holds a password." }));
}
```

Declare it in `ripple.toml`, then check and restart as in step 1:

```toml
[[hook]]
name = "no-secrets"
on = "send"
run = ["/home/ada/hooks/no-secrets"]
```

Write the program by these rules:

- Read standard input to its end. It holds one JSON object on one line, and the `message` has the [`body`](/ripple/reference/tools/#send) at a `send` gate.
- Exit `0` and print only whitespace to allow the message. Exit `0` with one JSON object to decide: `{"decision":"refuse","reason":"..."}` refuses it at `send`. Exit `2` refuses it with its standard error as the reason, and its standard output is ignored.
- Print nothing else to standard output. Any other text there makes the hook fail, so write logs to standard error.
- Write each key once, and build the answer with a JSON library, as `JSON.stringify` does here. A repeated key keeps its last value, so a hook that joins strings by hand could let a later key replace the one it meant.
- Make the reason say what was found, never the content itself: `The body holds a password.`, not the password. A reason reaches the daemon's log, and the sender too when [`tell_sender`](/ripple/reference/configuration-file/#tell_sender) allows it.
- Keep the program and `ripple.toml` writable by your user only. A command hook reads the body in clear, and anyone who can change the program can read every message it checks.

A program that cannot start, exits with another status, passes its [`timeout_ms`](/ripple/reference/configuration-file/#timeout_ms) (5000 by default) or answers outside these rules has failed. At a gate, [`on_failure`](/ripple/reference/configuration-file/#on_failure) decides: the default `closed` refuses the send and tells the sender to send it once more. For a check that must not block a team when it breaks, set `on_failure = "open"`, and accept that a broken check lets messages through.

When `builder-1` sends a body with `password=hunter2`, the sender gets:

```json
{"error":{"code":"message_refused","message":"The hook no-secrets refused this message: The body holds a password. No message was stored. Change the message and send it again, or tell your operator.","hook":"no-secrets","reason":"The body holds a password.","to":"coordinator"}}
```

When the program exits `1`, the sender gets `hook_failed` instead, and nothing is stored:

```json
{"error":{"code":"hook_failed","message":"The hook no-secrets could not check this message, so no message was stored. Send it again once, and tell your operator if it fails again.","hook":"no-secrets"}}
```

## 3. Hold results for review

A `deliver` hook holds a message for the operator before its recipient can see it. This table holds every result that a builder sends:

```toml
[[hook]]
name = "review"
on = "deliver"
from = "builder-*"
kind = "result"
decide = "hold"
reason = "A lead checks results first."
```

The sender's send still returns a receipt, because the message is stored. The sender learns of the hold from [`wait`](/ripple/reference/tools/#wait), in its [`held` list](/ripple/reference/tools/#wait), with the state `held`:

```json
{"messages":[],"abandoned":[],"held":[{"id":"msg_yet6zc9371358xtyzbv3","kind":"result","from":"builder-1","to":"coordinator","conversation":"msg_yet6zc9371358xtyzbv3","sent_at":"2026-12-13T20:07:42.642Z","state":"held"}],"unread_left":0}
```

The entry has no [`hook` or `reason`](/ripple/reference/tools/#wait), because a `deliver` hook does not tell the sender by default. The operator sees both:

```sh
ripple hold list
```

```text
ID                        SENT AT                   FROM       TO           KIND    HOOK    REASON
msg_yet6zc9371358xtyzbv3  2026-12-13T20:07:42.642Z  builder-1  coordinator  result  review  A lead checks results first.
```

The operator decides each one:

- [`ripple hold release <id>`](/ripple/reference/cli/#ripple-hold-release) lets the message reach its recipient. Ripple first runs the `deliver` hooks that the message has not met. It prints `Released <id>.` when they all pass, `<id> is held again by <hook>: <reason>` when one holds it again, or `<id> was rejected by <hook>: <reason>` when one refuses it. It also refuses the release of a message that starts a conversation, and the message stays held, when the sender can no longer send to the recipient: see [`ripple hold release`](/ripple/reference/cli/#ripple-hold-release).
- [`ripple hold reject <id>`](/ripple/reference/cli/#ripple-hold-reject) keeps the message from its recipient for good. The sender learns of the rejection from [`wait`](/ripple/reference/tools/#wait), with the state `rejected`. A rejected question comes instead as an abandoned question, with the cause `rejected`.

While a hold stands, the sender cannot reply to the message. [`reply`](/ripple/reference/tools/#reply) refuses it:

```json
{"error":{"code":"message_withheld","message":"msg_yet6zc9371358xtyzbv3 is held for your operator and has not reached its recipient, so it takes no reply. Wait for news, or tell your operator.","id":"msg_yet6zc9371358xtyzbv3","state":"held"}}
```

The sender waits for the operator's decision, or tells its own operator. It never sends the same content again in another form.

## 4. Record every change with an audit hook

An audit hook runs after Ripple stores a change to a message, and it cannot change the message. It never receives the body, so the record holds no message text. This program appends each event to a file, one event to a line:

`/home/ada/hooks/ledger`, made executable with `chmod +x`:

```sh
#!/bin/sh
cat >> /home/ada/hooks/ledger.jsonl
echo >> /home/ada/hooks/ledger.jsonl
```

Declare it with `on` set to the audit point you want, here `sent`:

```toml
[[hook]]
name = "ledger"
on = "sent"
run = ["/home/ada/hooks/ledger"]
```

Each audit event is one JSON object. For the held result of step 3, the ledger gets:

```json
{"ripple":"<version>","hook":"ledger","on":"sent","message":{"id":"msg_yet6zc9371358xtyzbv3","kind":"result","from":"builder-1","to":"coordinator","conversation":"msg_yet6zc9371358xtyzbv3","sent_at":"2026-12-13T20:07:42.642Z","state":"held"}}
```

The `<version>` stands for the version `ripple --version` prints. The audit event names the message, its agents and the state that the change stored, here `held`, and never its body. [`on`](/ripple/reference/configuration-file/#on) lists the seven audit points and the call that gives each. The program must exit `0`: any other exit, a signal or a timeout is a failure, which Ripple logs and never retries. [Handling messages](/ripple/learn/handling-messages/#audit-hook) says how the queue of events behaves.

To alert on what happens without an audit hook, watch the lines that [`ripple serve`](/ripple/reference/cli/#ripple-serve) writes. Each hold reads `hook <hook> held <id> from <from> to <to>: <reason>`, and a failed run names its hook.

## 5. Alert the operator when a message is held

A hold that nobody sees is a silent stall: the message waits, and so does its sender. An audit hook on `held` runs right after each hold is stored, the loop guard's holds included, so it can tell you. The [example hook](https://github.com/koinara-ai/ripple/blob/main/examples/hooks/alertOnHold.ts) reads the event, builds one alert from the message's kind, id and agents, and shows it as a desktop pop-up: `osascript` on macOS, `notify-send` on Linux. Save it where your hooks live, made executable with `chmod +x`, and declare it:

```toml
[[hook]]
name = "alert-on-hold"
on = "held"
run = ["/home/ada/hooks/alertOnHold.ts"]
```

Check the file and restart as in step 1. When `builder-1` sends the result of step 3, the operator's desktop shows a pop-up titled `Ripple holds a message`, with the text `Held result msg_yet6zc9371358xtyzbv3 from builder-1 to coordinator. Run: ripple hold list`. [`ripple hold list`](/ripple/reference/cli/#ripple-hold-list) gives the hook and the reason.

To reach a chat or a pager instead, set `RIPPLE_ALERT_URL` to its address in the daemon's environment. The hook then posts the same text there with `curl`, and shows no desktop pop-up. The alert never holds the body, which an audit event does not carry. A daemon with no desktop session, such as one a service manager starts, cannot show a pop-up, so it needs that address.

The hook exits `1` when its notification command fails, so Ripple logs the failure and never retries it, as step 4 says. An alert is best effort, and [`ripple hold list`](/ripple/reference/cli/#ripple-hold-list) stays the way to find every hold.

## 6. Check which hooks run

[`ripple hook list`](/ripple/reference/cli/#ripple-hook-list) shows every hook the daemon runs, in the order they run:

```sh
ripple hook list
```

```text
NAME           ON       FROM       TO         KIND    ACTION                                            TELL SENDER  DEFAULT  REASON
outside        send     *          partner-*  *       refuse                                            yes          no       No messages leave the team.
no-secrets     send     *          *          *       run /home/ada/hooks/no-secrets (5000 ms, closed)  yes          no
loop-guard     deliver  *          *          *       hold at 60 in 600s                                yes          yes      These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.
review         deliver  builder-*  *          result  hold                                              no           no       A lead checks results first.
ledger         sent     *          *          *       run /home/ada/hooks/ledger (5000 ms)              no           no
alert-on-hold  held     *          *          *       run /home/ada/hooks/alertOnHold.ts (5000 ms)      no           no
```

`loop-guard` is the default hook. It runs unless `ripple.toml` turns it off, as [Messages held for the operator](/ripple/learn/handling-messages/#messages-held-for-the-operator) describes.

A command hook's `ACTION` names its program and its timeout, with its [`on_failure`](/ripple/reference/configuration-file/#on_failure) at a gate, and an audit hook's row, as `ledger` has, shows no `on_failure`: see [`ripple hook list`](/ripple/reference/cli/#ripple-hook-list).

## Next

The [configuration file reference](/ripple/reference/configuration-file/#hook) lists every key of a hook. [Retries](/ripple/learn/retries/#refusal) says which refusals a sender may retry, and [the tools reference](/ripple/reference/tools/#held-and-rejected-messages) says what a held or rejected message shows.
