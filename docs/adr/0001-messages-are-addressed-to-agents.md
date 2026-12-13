# Messages are addressed to agents, not sessions or roles

Every Ripple message goes to exactly one agent: a durable participant that an operator registers under a name, and that owns one inbox for as long as it exists. A harness session cannot be an address: MCP 2026-07-28 has no protocol session, OMP and OpenCode share one connection among sessions, harness session ids differ per harness and change on restart, and Ripple does not launch agents, so it cannot mint session ids the way Orca does. A role cannot be an address either: two builders behind one `builder` address would take each other's messages, and the first use case needs each answer to reach the builder that asked.

The rules that follow from it:

- **Agent name.** 1 to 32 characters: lowercase letters, digits and `-`, starting with a letter and not ending with `-` (`^[a-z]([a-z0-9-]{0,30}[a-z0-9])?$`). Names are compared exactly: `Builder-1` is refused, not folded. `ripple` is reserved.
- **Address.** In this version, an address is the agent's name.
- **No reuse.** A name is never given to another agent on the same daemon, even after its agent is removed, so an address in stored messages always means one agent.
- **Room to grow.** `@` never appears in a name and is reserved: `<name>@<daemon>` for an agent hosted by another Ripple daemon, and a leading `@` for a later group address. This version refuses any address containing `@`, with an error that says such addresses are not supported yet. Messages carry addresses as strings, so those forms extend the format without changing it.
- **One recipient.** A message has exactly one recipient. One send may list several agents, and then stores one message for each ([ADR 0026](0026-one-send-stores-one-message-per-recipient.md)). Groups and queues are still not built. A send to an unknown or removed agent, to an agent outside the sender's reach, or to the sender itself, is refused and stores nothing. (Amended: a send may now name a list of agents, ADR 0026; and contacts limit its reach, ADR 0042.)
- **Replies.** A reply goes to the agent that sent the message it answers. Ripple derives that recipient; the replier does not choose it. (Amended: a reply to a message the replier sent goes to that message's recipient, ADR 0006.)
- **Offline recipients.** A send never needs the recipient connected. The inbox belongs to the agent and survives session, harness and daemon restarts.
- **Discovery.** An agent can read its own address and list the addresses of the agents it can send to. (Amended: contacts limit the list, ADR 0042.)

## Considered Options

- **Session addresses**, such as Orca's `orca_session_id` and Herdr Mail's pane ids: rejected for the reasons above. Herdr pane ids also change on a move, get reissued and repeat across Herdr sessions.
- **Role or group addresses with competing consumers**, such as Orca's `run:` mailboxes and `@all`: rejected for v1. The reserved leading `@` keeps room for groups.
- **Opaque ids as addresses, with names for display:** rejected. Models and people write addresses in prompts, and an operator-chosen name is as stable as an id because it is never reissued.
- **URI addresses** (`ripple://host/name`): rejected. Longer for a model to type, with nothing gained on one machine, and `name@daemon` extends just as well.

## Consequences

- Several builders are several agents (`builder-1`, `builder-2`), each with its own MCP configuration. Sessions that share one configuration share one identity, and Ripple cannot tell two live sessions of one agent apart.
- A new session of an existing agent inherits that agent's unfinished messages. The agent skill teaches reading the inbox when a session starts.
- A later notifier adapter may attach harness session handles to an agent as delivery hints. They never become addresses.
