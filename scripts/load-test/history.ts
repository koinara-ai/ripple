import { Database } from 'bun:sqlite';

// A store that has been in use for a while: each agent has received `perAgent` messages from
// random peers, all handled long ago. Most are acknowledged notes; every fourth is a question it
// answered, and every tenth a question its asker withdrew, which it was told of. Nothing is ever
// deleted (ADR 0004), so every agent's history only grows.
//
// ADR 0012 lets only the daemon open a running store. This writes while the daemon is stopped,
// to the schemas this script was written for, and refuses any other. Version 3 added a column to
// agents, version 4 a nullable `sent_with` to messages (null for a message sent to one agent, as
// every message here is) and version 5 only indexes, so the rows below fit all four.

const writtenForStoreVersions = [2, 3, 4, 5];

const crockford = '0123456789abcdefghjkmnpqrstvwxyz';

const messageId = () =>
  `msg_${Array.from({ length: 20 }, () => crockford[Math.floor(Math.random() * 32)]).join('')}`;

type Pair = { sender: string; recipient: string };

export const checkStoreVersion = (version: number) => {
  if (!writtenForStoreVersions.includes(version)) {
    throw new Error(
      `--history writes stores of versions ${writtenForStoreVersions.join(', ')}, and this one is ${version}: update scripts/load-test/history.ts`,
    );
  }
};

const openSeededStore = (storePath: string) => {
  const database = new Database(storePath);
  database.run('pragma foreign_keys = on');
  const version =
    database.query<{ user_version: number }, []>('pragma user_version').get()?.user_version ?? 0;
  try {
    checkStoreVersion(version);
  } catch (error) {
    database.close();
    throw error;
  }
  return database;
};

const statementsOf = (database: Database) => ({
  note: database.query(
    `insert into messages (id, kind, sender, recipient, conversation, sent_at, state, read_at,
       acknowledged_at, body)
     values ($id, 'note', $sender, $recipient, $id, $at, 'acknowledged', $at, $at, $body)`,
  ),
  question: database.query(
    `insert into messages (id, kind, sender, recipient, conversation, sent_at, state, read_at,
       acknowledged_at, question_state, body)
     values ($id, 'question', $sender, $recipient, $id, $at, 'acknowledged', $at, $at, 'pending',
       $body)`,
  ),
  answer: database.query(
    `insert into messages (id, kind, sender, recipient, conversation, reply_to, sent_at, state,
       read_at, acknowledged_at, body)
     values ($id, 'answer', $sender, $recipient, $question, $question, $at, 'acknowledged', $at,
       $at, $body)`,
  ),
  answered: database.query(
    "update messages set question_state = 'answered', answer = $answer where id = $question",
  ),
  withdrawn: database.query(
    `update messages set question_state = 'abandoned', abandon_cause = 'withdrawn',
       abandonment_told_at = $at where id = $question`,
  ),
});

export const writeHistory = (storePath: string, names: string[], perAgent: number) => {
  const database = openSeededStore(storePath);
  const statements = statementsOf(database);
  const at = new Date(Date.now() - 86_400_000).toISOString();
  const body = `history ${'x'.repeat(190)}`;
  // The answer is stored after its question and before the question names it, as replying does.
  const write = ({ sender, recipient }: Pair, index: number) => {
    const id = messageId();
    if (index % 4 === 0) {
      const answer = messageId();
      statements.question.run({ id, sender, recipient, at, body });
      statements.answer.run({
        id: answer,
        sender: recipient,
        recipient: sender,
        question: id,
        at,
        body,
      });
      statements.answered.run({ answer, question: id });
    } else if (index % 10 === 1) {
      statements.question.run({ id, sender, recipient, at, body });
      statements.withdrawn.run({ question: id, at });
    } else {
      statements.note.run({ id, sender, recipient, at, body });
    }
  };
  database.transaction(() => {
    names.forEach((recipient, position) => {
      const others = names.filter((_, other) => other !== position);
      for (let index = 0; index < perAgent; index += 1) {
        const sender = others[Math.floor(Math.random() * others.length)] ?? recipient;
        write({ sender, recipient }, index);
      }
    });
  })();
  database.close();
};
