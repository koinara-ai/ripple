# Agents use Ripple through ten MCP tools

An agent does everything it can do in Ripple through ten tools of the MCP server `ripple`, and through nothing else (ADR 0013). The skill names each tool and says when to call it (ADR 0007), so the list is fixed before the skill is written. Every tool acts as the agent whose token signed the request, and none takes a sender (ADR 0002). Each name is one lowercase word with no `_`, because Gemini CLI's policy engine names tools `mcp_<server>_<tool>`. The names are the glossary's verbs and nouns.

| Tool | What it does |
| --- | --- |
| `agents` | Says which agent you are, and lists you and the agents you can send to, each with its status, active or removed. (Amended: a scoped agent lists itself and its contacts, and any other agent itself and the agents that are not scoped, ADR 0042.) |
| `send` | Starts a conversation: sends a note, a question or a result to one agent or several, one message each (amended by ADR 0026). |
| `reply` | Replies to a message you received, in its conversation, and acknowledges that message. An answer settles a pending question. |
| `inbox` | Lists your open messages, oldest first, without their content. Changes nothing. |
| `read` | Returns the content of messages you sent or received. Those addressed to you become read. Without ids it returns your oldest unread messages. |
| `acknowledge` | Marks messages you received as handled. |
| `questions` | Lists the pending questions you owe and those you asked. |
| `withdraw` | Abandons a pending question you asked. |
| `conversations` | Lists your conversations, latest activity first. Given a conversation, lists its messages without content. Changes nothing. |
| `wait` | Returns your news, waiting up to `timeout_seconds` for some to arrive (ADR 0008). |

ADR 0027 adds an eleventh tool, `search`, which finds the messages you sent or received by words, sender and kind, without their content. ADR 0044 adds a twelfth, `news`, which a wake path inside the session holds until its agent has news, and which a model does not call.

- **`agents` answers both discovery questions.** An agent learns its own address and the addresses it can send to in one call, which is the first step of every session (ADR 0001). Removed agents within its reach are listed as removed, so a model that remembers an old address learns why a send to it is refused; one outside its reach is not listed. (Amended: the list holds only the caller's reach, ADR 0042.)
- **`acknowledge` is its own tool.** An agent reads a message, acts on it, then acknowledges it (ADR 0004). An option on `read` would invite acknowledging before acting. `wait` also returns content and acknowledges only notes and answers, and only when asked, so a question or a result still needs a call of its own. (Amended: a wait with `acknowledge: true` acknowledges the notes and answers it returns, issue #157.)
- **`send` and `reply` stay apart.** A reply takes no recipient, because Ripple derives it, and its conversation comes from the message it replies to. It also acknowledges that message (ADR 0006). One tool with an optional replied-to message would hide that difference behind one argument.
- **`conversations` recovers work in progress.** A builder that asks its question as a reply to the handover note acknowledges that note (ADRs 0004 and 0006). If its session ends, a new session finds the assignment through this listing, then reads the note by id. A coordinator uses the same listing to find assignments that still lack a result, since Ripple tracks no assignments (ADR 0006). The listing returns the 50 conversations with the latest activity. Each one shows the other agent, its first message (id, sender and kind), its latest message, how many messages it holds and whether one of them is a result.
- **Operator work is not a tool.** Registering, rotating, removing and inspecting are `ripple` commands for the operator (ADR 0013).

## Considered Options

- **`whoami` and `agents` as two tools:** two calls at the start of every session for what one result can hold.
- **Acknowledging as an option of `read`**, which Delivery semantics left open: see above. `wait` takes such an option, `acknowledge`, for notes and answers only: the agent opts in, questions and results stay open, and `conversations` recovers a note acknowledged before it was acted on (ADR 0004). (Amended: issue #157.)
- **A separate tool for the messages of one conversation**, such as `conversation` beside `conversations`: two names one letter apart are easy for a model to confuse, and both list without changing anything.
- **Pending questions inside `inbox`:** the questions an agent asked are in the other agent's inbox, not its own, and a question it owes may already be acknowledged.
- **Fewer tools with modes**, such as one `messages` tool that sends, lists and reads: a model picks a tool by its name and description. Harnesses also allow or deny tools by name, so an operator can, for example, allow the listing tools without asking while confirming each `send`.
- **No conversation listing:** a builder that lost its session would depend on the coordinator's follow-up to find its own assignment again.

## Consequences

- The skill teaches session start as `agents`, `inbox` and `questions`, and teaches `conversations` when a session resumes work or follows up on work it handed out.
- The skill's test that compares the tools it names with the tools the daemon registers (ADR 0007) pins this list. A new tool, or a renamed one, is a change to the skill and is released as `feat(skill)`. (Amended: the test compares the skill with the committed public contract, which an e2e test proves equal to the tools the daemon registers, and checks each tool's arguments too, issue #503.)
- Wire format and versioning names each tool's arguments and results, and the fields of a conversation in the listing.
