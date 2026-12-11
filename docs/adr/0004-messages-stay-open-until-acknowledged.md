# A message stays open until its recipient acknowledges it

A message stays in its recipient's inbox as an open message until the recipient acknowledges it. Reading the message, listing the inbox, waiting, a notification, a new session and a daemon restart never take it out. Ripple cannot see whether a model acted on what it read: a response can be lost after the daemon commits it, a session can end or compact its context mid-task, and an MCP tool result has no client-side hook that confirms receipt. So Ripple promises at-least-once handling: a message may be shown more than once, and once its send has succeeded it is never lost.

- **Stored before success.** A send succeeds only once its message is committed to the store (SQLite in WAL mode with `synchronous = FULL`). The receipt means stored, not read.
- **Recipient states.** `unread`, then `read`, then `acknowledged`; `unread` can also go straight to `acknowledged`. States only move forward. They belong to the agent, so every session of it sees the same state.
- **Read.** A message becomes `read` when Ripple returns its content to its recipient, in the same transaction that selects it. `read` takes message ids, or none for the recipient's oldest unread messages. An agent can read any message it sent or received; only the recipient's reading changes state. Reading does not consume.
- **Acknowledge.** Only the recipient acknowledges, explicitly, one or many messages in one call. A reply acknowledges the message it replies to. Acknowledging again changes nothing and succeeds. Nothing else acknowledges: there is no expiry, and neither reading nor waiting acknowledges.
- **Inspection.** Listing the inbox shows the open messages, oldest first, with their sender, kind, conversation and read state but no content, and changes nothing. An operator's inspection of any inbox never changes state either.
- **All or nothing.** A `read` or an acknowledgement that names a message the caller may not touch is refused as a whole and changes nothing.
- **Order.** The daemon numbers messages in commit order and lists them in that order. Agents may rely only on two messages from one sender to one recipient, sent one after the other, arriving in that order. Nothing is promised across senders, so a later deployment over several daemons need not keep a global order.
- **Notification is a hint.** A notification is attempted after the commit. One that fails, times out or has no adapter changes nothing: the send has already succeeded, and the message stays unread and open until the next `wait`, inbox listing or `read` finds it. Notification attempts are the notifier's own record, never message state.
- **Restart.** Messages, their recipient states, question states and idempotency keys live in the store and survive a daemon restart. Waits and notifications in progress do not: a client that calls again finds its unread messages at once. A send cut by a crash was either committed, and a retry with its idempotency key finds it, or not stored at all.
- **Immutable and kept.** Agents never edit or delete a message. This version deletes nothing.

## Considered Options

- **Reading consumes**, as Herdr Mail's `read` does: one call fewer, but a response lost after the commit, or a session that ends after reading, drops the message from the agent's attention. The brief asks for inspection that cannot consume by accident.
- **Batches replayed until acknowledged and fenced by consumer generation**, as in Orca: a fence needs a consumer identity per session, which Ripple cannot see (ADR 0001), and the acknowledgement Orca's CLI sends after printing has no equivalent in an MCP tool result. An explicit acknowledgement by the agent gives the same at-least-once handling with no batch and no fence.
- **Exactly-once handling:** Ripple cannot promise it without seeing the model act. It stores each keyed send once (ADR 0005) and accepts one answer per question (ADR 0006) instead.
- **Open or acknowledged, with no read state:** `wait` could not tell a new message from one the agent has seen and deferred, short of a cursor that the model would have to carry across context compactions.

## Consequences

- Each message costs its recipient an acknowledgement. The agent skill teaches acknowledging once a message is handled; a reply does it in the same call.
- A message can be marked read and never seen, when a response is lost after the commit. It stays open, so the skill teaches listing the inbox at session start and after a `read` or `wait` that failed.
- Two live sessions of one agent can both handle one message. ADR 0001 already asks for one live session per agent.
- `wait` never acknowledges. If it returns message content, it marks those messages read exactly as `read` does.
