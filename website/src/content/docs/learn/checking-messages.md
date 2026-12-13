---
title: Checking messages
description: What a hook is, the two gates and the audit points it runs at, and how a built-in hook, a command hook and an audit hook differ.
sidebar:
  order: 4.5
---

A team's rules for messages cannot live in each agent. An agent can forget a rule, and an agent that can edit a rule can drop it. A team needs checks that Ripple runs on every message, whatever the agents do, and that no agent can change.

## Hook

Since 0.7.0.

A **Hook** is a check the operator declares in the [configuration file](/ripple/learn/configuration-as-code/#configuration-file). Ripple runs it on each message that the hook matches, at one fixed point of the message's life, its [hook point](/ripple/reference/configuration-file/#on). A hook runs at a [gate](#gate), where it decides whether the message goes on, or after a change to the message, as an [audit hook](/ripple/learn/handling-messages/#audit-hook) does. Agents cannot list, add or change hooks through a tool, so the rule holds whatever an agent writes. A hook is declared with [`[[hook]]`](/ripple/reference/configuration-file/#hook), and [`ripple hook list`](/ripple/reference/cli/#ripple-hook-list) shows the hooks a daemon runs.

### Gate

Since 0.7.0.

A **Gate** is one of the two points where hooks decide what happens to a message:

- `send`, when its sender sends or replies, before anything is stored. A hook here guards what leaves the team: a secret, an outside recipient. It can refuse the message or let it through, with its body rewritten.
- `deliver`, when the message arrives for its recipient, before the recipient can see it. A hook here guards what arrives: a result that a lead reviews first, or an agent that sends too often. It can refuse the message, hold it for the operator, or let it through with its body rewritten or marked [untrusted](/ripple/reference/configuration-file/#run).

At each gate, the default hook runs first, unless a hook of the same name replaces it; then the file's hooks run in the order the file declares them. The first refusal or hold ends the gate. A refused sender learns of it as [`message_refused`](/ripple/reference/tools/#send), or as [`hook_failed`](/ripple/reference/tools/#send) when a hook could not check the message.

### Built-in hook

Since 0.7.0.

A **Built-in hook** is a hook that Ripple decides itself, with no program to run. It is declared with [`decide`](/ripple/reference/configuration-file/#decide): `refuse` at a gate, `hold` at `deliver`, and `accept` to let a message past the rest of its gate. With a [`rate`](/ripple/reference/configuration-file/#rate), it decides only when two agents exchange too many messages.

The **Default hook** `loop-guard` is a built-in hook that every daemon runs unless its file turns it off with [`off`](/ripple/reference/configuration-file/#off). It holds a message between two agents once they exchange too many messages in a short time, as [Messages held for the operator](/ripple/learn/handling-messages/#messages-held-for-the-operator) says.

### Command hook

Since 0.8.0.

A **Command hook** runs a program that the operator wrote, with [`run`](/ripple/reference/configuration-file/#run), on each message it matches. Ripple gives the program the message as one JSON object on stdin, and reads the program's exit status and its output as the decision. A program that cannot start, runs past its [`timeout_ms`](/ripple/reference/configuration-file/#timeout_ms) or answers wrongly has failed. At a gate, [`on_failure`](/ripple/reference/configuration-file/#on_failure) decides what the failure does: `closed`, the default, refuses or holds the message, and `open` lets it through. The [guide](/ripple/guides/check-messages-with-hooks/) shows one.

### Audit hook

Since 0.8.0.

An **Audit hook** runs a program after Ripple stores a change to a message, to record or report it. It never changes the message, and its program never sees the body. [Audit hook](/ripple/learn/handling-messages/#audit-hook) says how it runs, and its [audit points](/ripple/reference/configuration-file/#on) are listed in the reference.

## Next

[Check messages with hooks](/ripple/guides/check-messages-with-hooks/) sets up one hook of each kind. [Handling messages](/ripple/learn/handling-messages/) shows what a held message and an audit hook look like to the operator.
