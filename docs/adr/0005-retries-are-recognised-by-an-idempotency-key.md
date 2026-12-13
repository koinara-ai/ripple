# A retried send is recognised by its idempotency key

A send or a reply may carry an idempotency key that its sender chooses. Ripple stores at most one message per sender and key. A second send with the same key and the same content stores nothing and returns the receipts of the earlier send, marked as replays: one receipt, or one for each agent of a send to several (ADR 0026). (Amended: the key names a whole send, which may store several messages.) With different content it is refused and stores nothing, except that a body a hook rewrote is not compared. (Amended: a retry after a rewrite skips the body, ADR 0025.) A send without a key is stored every time. Retries come from a model that calls a tool again after an error or a timeout, and only the sender knows whether two identical sends are one message or two.

- **Scope.** The sending agent. Two agents may use the same key for different messages.
- **Same content.** The same recipient, kind, body and replied-to message. For a send to a list, the key names the whole send, and the same content is the same recipients in the same order (ADR 0026). (Amended: a send may now name a list of agents.) When a hook rewrote the body of any message of the send, the stored body is not the one submitted, so a retry is compared on recipient, kind and replied-to message only, and a reused key with another body gets the first receipts instead of `idempotency_key_conflict`. (Amended: the retry comparison after a rewrite, ADR 0025.)
- **Lifetime.** As long as the message. This version deletes nothing, so an agent can never reuse a key. A later retention policy that deletes messages decides how long their keys outlive them.
- **Form.** A string of 1 to 128 characters.
- **Answers.** A question takes one answer (ADR 0006). A second answer is refused, and the error names the first, unless it replays the first through its key.
- **Recipients.** A message the recipient sees again keeps its id and content, and its states only move forward (ADR 0004). Recognising a message it has already handled is the recipient's part.

## Considered Options

- **A required key on every send**, as Orca requires request ids on its mutations: the CLI can mint one, but a model would have to invent a key for every call, and a call without one would fail. With an optional key the plain send stays simple, and the skill asks for a key where a duplicate would cost work.
- **No deduplication**, as in Herdr Mail: a send retried after a timeout is stored twice, while the brief asks for clear behaviour when a message arrives twice.
- **Matching by content** within a time window: it silently merges two real messages with the same text, such as two "done" notes, and the window is arbitrary.
- **A key scoped to the daemon or to a time window:** daemon scope lets one agent's key collide with another's, and a window adds a clock rule that this version does not need.

## Consequences

- The agent skill teaches passing a key on every question, result and handover of work, reusing it on a retry, and never reusing it for a different message.
- A retry without a key stores a second message with a new id. Ripple does not hide it.
