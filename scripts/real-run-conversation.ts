// The conversation of a real run, for both of its modes: what the run reads back from the daemon,
// the four-message flow it checks, and how the messages are published.

import { run } from './processes';
import { connect, listPages, pagesOf, rippleEnvironment } from './ripple-daemon';

export type MessageSummary = {
  id: string;
  kind: string;
  from: string;
  to: string;
  sent_at: string;
  state: string;
};

type Daemon = { binary: string; dataDirectory: string; port: number };

// Every message's summary, as the coordinator lists its conversations: cheap enough to poll.
export const collectSummaries = async (daemon: Daemon, coordinatorToken: string) => {
  const client = await connect(`http://127.0.0.1:${daemon.port}/mcp`, coordinatorToken);
  try {
    const conversations = await listPages<{ conversation: string }>(
      pagesOf(client, 'conversations', {}),
      'conversations',
    );
    const summaries: MessageSummary[] = [];
    for (const { conversation } of conversations) {
      summaries.push(
        ...(await listPages<MessageSummary>(
          pagesOf(client, 'conversations', { conversation }),
          'messages',
        )),
      );
    }
    return summaries;
  } finally {
    await client.close();
  }
};

// The summaries, and every message as `ripple inspect message` prints it, for the evidence.
export const collectConversation = async (daemon: Daemon, coordinatorToken: string) => {
  const summaries = await collectSummaries(daemon, coordinatorToken);
  const messages = await Promise.all(
    summaries.map(
      async ({ id }) =>
        (
          await run([daemon.binary, 'inspect', 'message', id], {
            env: rippleEnvironment(daemon.dataDirectory, daemon.port),
          })
        ).stdout,
    ),
  );
  return { summaries, messages };
};

export const checkFlow = (summaries: MessageSummary[]) => {
  const has = (kind: string, from: string, to: string) =>
    summaries.some(
      (message) => message.kind === kind && message.from === from && message.to === to,
    );
  return {
    'coordinator handed work to builder (note)': has('note', 'coordinator', 'builder'),
    'builder asked the coordinator (question)': has('question', 'builder', 'coordinator'),
    'coordinator answered (answer)': has('answer', 'coordinator', 'builder'),
    'builder delivered its result (result)': has('result', 'builder', 'coordinator'),
  };
};

export const messagesMarkdown = (messages: string[]) =>
  `# Messages\n\n${messages.map((message) => `\`\`\`text\n${message}\`\`\``).join('\n\n')}\n`;
