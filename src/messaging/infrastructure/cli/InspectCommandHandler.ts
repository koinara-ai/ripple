import { Maybe } from '../../../shared/domain/Maybe';
import type { CommandOutput } from '../../../shared/infrastructure/cli/CommandFailure';
import type { DaemonClient } from '../../../shared/infrastructure/cli/DaemonClient';
import { formatTable } from '../../../shared/infrastructure/cli/formatTable';

// `ripple inspect ...`: the operator's look into the store through the daemon. It changes nothing
// (ADRs 0004 and 0013).
export class InspectCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async inbox(agent: string): Promise<CommandOutput> {
    const summaries = await this.openMessagesFrom(agent, Maybe.none());
    const rows = summaries.map((summary) => [
      this.daemonClient.readField(summary, 'id'),
      this.daemonClient.readField(summary, 'sent_at'),
      this.daemonClient.readField(summary, 'from'),
      this.daemonClient.readField(summary, 'kind'),
      this.daemonClient.readField(summary, 'state'),
      this.daemonClient.readField(summary, 'conversation'),
      this.describeQuestion(summary),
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

  // Every page, from the given cursor on: the operator sees the whole inbox (overview, CLI output).
  private async openMessagesFrom(
    agent: string,
    cursor: Maybe<string>,
  ): Promise<Record<string, unknown>[]> {
    const query = cursor.fold(
      () => '',
      (id) => `?cursor=${encodeURIComponent(id)}`,
    );
    const { body } = await this.daemonClient.send(
      'GET',
      `/operator/agents/${encodeURIComponent(agent)}/inbox${query}`,
    );
    const page = this.daemonClient.readRecords(body, 'messages');
    return this.daemonClient.readOptionalField(body, 'next_cursor').fold(
      () => Promise.resolve(page),
      async (next) => [...page, ...(await this.openMessagesFrom(agent, Maybe.some(next)))],
    );
  }

  // pending, answered by <id> or abandoned; empty for a message that is not a question.
  private describeQuestion(summary: Record<string, unknown>): string {
    return this.daemonClient.readOptionalRecord(summary, 'question').fold(
      () => '',
      (question) => {
        const state = this.daemonClient.readField(question, 'state');
        return this.daemonClient.readOptionalField(question, 'answer').fold(
          () => state,
          (answer) => `answered by ${answer}`,
        );
      },
    );
  }
}
