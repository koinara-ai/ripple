// The one ordered list of forward-only migrations for ripple.db (ADR 0012). Never edit or reorder
// an entry that has shipped: append a new one. Each table belongs to one repository adapter.
export const migrations = [
  `create table agents (
    name text primary key,
    token_hash text unique,
    status text not null check (status in ('active', 'removed'))
  ) strict`,
  // Messages, with every state later slices move (ADRs 0004, 0005, 0006, 0008). `sequence` only
  // grows, so it is commit order (ADR 0012); `id` is the random message id (ADR 0018). Kinds and
  // question states have no check, because SQLite can add one only by rebuilding the table and
  // the wire may grow new ones (ADR 0019): the domain guards the values.
  `create table messages (
    sequence integer primary key autoincrement,
    id text not null unique,
    kind text not null,
    sender text not null references agents (name),
    recipient text not null references agents (name),
    conversation text not null references messages (id),
    reply_to text references messages (id),
    sent_at text not null,
    state text not null check (state in ('unread', 'read', 'acknowledged')),
    read_at text,
    acknowledged_at text,
    question_state text,
    answer text references messages (id),
    abandon_cause text,
    removed_agent text references agents (name),
    abandonment_told_at text,
    body text not null,
    idempotency_key text,
    unique (sender, idempotency_key)
  ) strict;
  create index messages_by_recipient on messages (recipient, sequence);
  create index messages_by_sender on messages (sender, sequence);
  create index messages_by_conversation on messages (conversation, sequence);`,
  // When each agent was last seen, kept to within a minute (ADR 0023). Agents already stored were
  // never seen by this column, so they start without a value.
  'alter table agents add column last_seen_at text',
  // One send to several agents stores one message for each (ADR 0026). The idempotency key stays
  // on the first message, under the unique constraint above; every later message of the send
  // records that first message. A column added with a reference must default to null, so this
  // needs no rebuild of the table.
  `alter table messages add column sent_with text references messages (id);
  create index messages_by_send on messages (sent_with, sequence) where sent_with is not null;`,
  // Nothing is deleted (ADR 0004), so the reads of wait, read, inbox and questions go through
  // partial indexes that hold an agent's news (its unread and open messages, its pending questions
  // and its untold abandonments), never its whole history (issue #130).
  `create index messages_unread on messages (recipient, sequence) where state = 'unread';
  create index messages_open on messages (recipient, sequence) where state != 'acknowledged';
  create index messages_pending_by_sender on messages (sender, sequence)
    where question_state = 'pending';
  create index messages_pending_by_recipient on messages (recipient, sequence)
    where question_state = 'pending';
  create index messages_untold_by_sender on messages (sender, sequence)
    where question_state = 'abandoned' and abandonment_told_at is null;
  create index messages_untold_by_recipient on messages (recipient, sequence)
    where question_state = 'abandoned' and abandonment_told_at is null;`,
  // Contacts are mutual (ADR 0042): each pair is stored once from each side, so an agent's contacts
  // are one search of the primary key, and the index on contact serves the replace, which drops
  // every row naming the agent on either side. Whether an agent is scoped is its own row, so it
  // outlives the agent's last pair. A store made before has no contacts and no scoped agent.
  `create table contacts (
    agent text not null references agents (name),
    contact text not null references agents (name),
    primary key (agent, contact),
    check (agent != contact)
  ) strict, without rowid;
  create index contacts_by_contact on contacts (contact);
  create table scoped_agents (
    agent text primary key references agents (name)
  ) strict, without rowid;`,
  // Message hooks (ADR 0025). A refused send stores no message but leaves one refusal record per
  // message whose chain refused. A held message keeps `state` as stored, whose check SQLite could
  // change only by rebuilding the table: its hold lives in columns of its own, from which the wire
  // state is derived. Beside it, the trust mark, the sender's copy of a body a deliver hook
  // rewrote, and the rewrite mark on the message that holds the idempotency key. `rate` counts the
  // messages and the refusal records of one pair within a window, so both are indexed by the pair
  // and the time.
  `create table refusals (
    id text primary key,
    sender text not null references agents (name),
    recipient text not null references agents (name),
    refused_at text not null,
    hook text not null
  ) strict;
  create index refusals_by_pair on refusals (sender, recipient, refused_at);
  alter table messages add column hold_state text;
  alter table messages add column hold_hook text;
  alter table messages add column hold_reason text;
  alter table messages add column hold_tells_sender integer;
  alter table messages add column hooks_run text;
  alter table messages add column hold_told_at text;
  alter table messages add column rejection_told_at text;
  alter table messages add column trust text;
  alter table messages add column sender_body text;
  alter table messages add column rewritten integer;
  create index messages_by_pair on messages (sender, recipient, sent_at);`,
  // Each wait tells its sender the holds and rejections it was not told (ADR 0025), through a
  // partial index that holds only those, never the sender's whole history. A rejected question is
  // told through its abandonment instead. The operator's list of held messages, in commit order,
  // reads only the held ones.
  `create index messages_held on messages (sequence) where hold_state = 'held';
  create index messages_untold_holds on messages (sender, sequence)
    where hold_state is not null
      and ((hold_state = 'rejected' and rejection_told_at is null and kind != 'question')
        or (hold_state != 'rejected' and hold_told_at is null));`,
];
