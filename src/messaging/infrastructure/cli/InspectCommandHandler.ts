import { Maybe } from '@/shared/domain/Maybe';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type {
  DaemonClient,
  MessageSummary,
  QuestionState,
} from '@/shared/infrastructure/cli/DaemonClient';
import { formatColumns, formatTable } from '@/shared/infrastructure/cli/formatTable';
import { formatMessageEntry, indentedLines } from './formatMessageEntry';

// `ripple inspect ...`: the operator's look into the store through the daemon. It changes nothing
// (ADRs 0004 and 0013).
export class InspectCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async inspectInbox(agent: string): Promise<CommandOutput> {
    const summaries = await this.daemonClient.listInbox(agent);
    const rows = summaries.map((summary) => [
      summary.id,
      summary.sentAt,
      summary.from,
      summary.kind,
      summary.state,
      summary.conversation,
      this.questionColumn(summary),
    ]);
    if (rows.length === 0) {
      return { stdout: '', stderr: `${agent} has no open messages.\n` };
    }
    return {
      stdout: formatTable(
        ['ID', 'SENT AT', 'FROM', 'KIND', 'STATE', 'CONVERSATION', 'QUESTION'],
        rows,
      ),
      stderr: '',
    };
  }

  // Every match, newest first, without content; the daemon judges the criteria (ADR 0027).
  async inspectSearch(agent: string, criteria: [string, string][]): Promise<CommandOutput> {
    const matches = await this.daemonClient.search(agent, criteria);
    const rows = matches.map((match) => [
      match.id,
      match.sentAt,
      match.from,
      match.to,
      match.kind,
      match.state,
      match.conversation,
      this.questionColumn(match),
    ]);
    if (rows.length === 0) {
      return { stdout: '', stderr: `No messages of ${agent} match.\n` };
    }
    return {
      stdout: formatTable(
        ['ID', 'SENT AT', 'FROM', 'TO', 'KIND', 'STATE', 'CONVERSATION', 'QUESTION'],
        rows,
      ),
      stderr: '',
    };
  }

  // One `label  value` line per field that has a value, a blank line, then the body indented.
  async inspectMessage(id: string): Promise<CommandOutput> {
    const message = await this.daemonClient.showMessage(id);
    const fields: [string, Maybe<string>][] = [
      ['id', Maybe.some(message.id)],
      ['kind', Maybe.some(message.kind)],
      ['from', Maybe.some(message.from)],
      ['to', Maybe.some(message.to)],
      ['conversation', Maybe.some(message.conversation)],
      ['reply to', message.replyTo],
      ['sent at', Maybe.some(message.sentAt)],
      ['state', Maybe.some(message.state)],
      ['hook', message.hook],
      ['reason', message.reason],
      ['trust', message.trust],
      ['read at', message.readAt],
      ['acknowledged at', message.acknowledgedAt],
      ['question', message.question.map((question) => this.describeQuestion(question))],
      ['idempotency key', message.idempotencyKey],
    ];
    const lines = fields.flatMap(([label, value]) =>
      value.fold(
        () => [],
        (text) => [[label, text]],
      ),
    );
    // The body as the send gate left it, when a deliver hook rewrote it (ADR 0025).
    const senderCopy = message.senderBody.fold(
      () => [],
      (body) => ['', "The sender's copy:", ...indentedLines(body)],
    );
    const bodyLines = [...indentedLines(message.body), ...senderCopy];
    return { stdout: `${formatColumns(lines)}\n${bodyLines.join('\n')}\n`, stderr: '' };
  }

  // Oldest first, as the daemon pages a conversation.
  async inspectConversation(id: string): Promise<CommandOutput> {
    const messages = await this.daemonClient.listConversation(id);
    return { stdout: messages.map(formatMessageEntry).join(''), stderr: '' };
  }

  // The question's state, empty for other kinds.
  private questionColumn(summary: MessageSummary): string {
    return summary.question.fold(
      () => '',
      (question) => this.describeQuestion(question),
    );
  }

  private describeQuestion(question: QuestionState): string {
    return question.answer.fold(
      () => question.state,
      (answer) => `answered by ${answer}`,
    );
  }
}
