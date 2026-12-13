# Only questions carry an obligation

A message has one of four kinds: note, question, answer and result. A question is pending until its recipient answers it, once, or until it is abandoned: its asker withdraws it, the operator removes either agent, or the operator rejects it while a hook holds it. (Amended: the cause `rejected`, ADR 0025.) It never expires. No other kind owes anything. A note that hands over work and the result that reports on it are not tracked as a task, because tracking assignments is the start of the planning system the brief keeps out, and the brief asks for state only on pending questions.

- **Kinds.** `note` informs or hands over work. `question` owes its asker one answer. `answer` settles a question, unless a hook holds it. (Amended: a held answer settles nothing until released, ADR 0025.) `result` reports the outcome of work, with its evidence. A new conversation starts with a note, a question or a result; an answer is only ever a reply.
- **Replies.** A reply responds to one message the replier sent or received and may see; a message held or rejected for its recipient takes no reply, even from its sender, which is refused with `message_withheld`. (Amended: a reply would hand the recipient the hidden id, ADR 0025.) Ripple sends it to that message's other agent: the sender of a message received (ADR 0001), the recipient of a message sent. It files it in that message's conversation, and acknowledges a message received (ADR 0004). (Amended: an agent can now reply to its own message, to add to a conversation before the other side answers; until then it had to find a message from the other side or start a second conversation, which split one task's thread. Issue #153.)
- **Conversations.** A conversation is named after its first message and holds every reply that descends from it, so its messages always pass between the same two agents. An agent can list the messages of a conversation it takes part in, without content, changing nothing.
- **Answering.** An answer must reply to a pending question addressed to the replier: an answer to a message the replier sent is refused. The first answer settles the question. A later answer is refused, and the error names the first, unless it replays the first through its idempotency key (ADR 0005). An answer a hook holds settles nothing until the operator releases it: to its replier the question is no longer owed, to its asker it stays pending, and a second answer meanwhile is refused with `answer_held`. A rejected answer frees the question for another. (Amended: held answers and `answer_held`, ADR 0025.) Any other reply, a counter-question included, leaves the question pending.
- **Withdrawing.** Only the asker can withdraw its pending question, which then becomes abandoned. An answer that arrives afterwards is refused and says so. Withdrawing an answered question is refused, and withdrawing an abandoned one succeeds and changes nothing. The recipient cannot decline a question: it answers, even if only to say that it cannot.
- **Pending questions.** An agent can list the pending questions it owes and the pending questions it asked. A question held for its recipient, or with a held answer, is not owed. (Amended: held questions and answers, ADR 0025.)
- **Removed agents.** Removing an agent abandons, in the same change, every pending question it asked or was asked, and records which agent's removal did it. Its inbox and messages are kept, and a reply to it is refused like any send to a removed agent (ADR 0001).
- **Acknowledgement is separate.** Acknowledging a question does not answer it, and answering it settles it whether or not it was acknowledged, once the answer is not held. (Amended: a held answer settles nothing until released, ADR 0025.)

## Considered Options

- **A task kind that a result closes:** Ripple could then list running assignments, but that starts the planning system the brief excludes and adds a second obligation lifecycle. A kind can be added later.
- **Herdr Mail's notify, ask and reply:** it has no result kind, and the brief names question, answer and result.
- **Orca's types** (`status`, `dispatch`, `worker_done`, `merge_ready`, `escalation` and more): they encode Orca's orchestration of runs and dispatches.
- **Questions that expire:** nobody can set the deadline well. The asker withdraws instead.
- **A recipient that declines or closes a question:** the asker would be left without a reason. An answer that says it cannot answer carries one.
- **A message from `ripple` telling an asker that its question was abandoned:** a message whose sender is no agent. The question's state changes instead, and waiting makes that observable.

## Consequences

- No message arrives when a question is abandoned, so a waiting asker must be woken by the state change itself. Waiting and waking in v1 defines how.
- A coordinator learns which assignments still lack a result from its conversations, not from Ripple state.
