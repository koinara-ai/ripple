import { Maybe } from '../../../shared/domain/Maybe';
import type { CommandOutput } from '../../../shared/infrastructure/cli/CommandFailure';
import type { DaemonAnswer } from '../../../shared/infrastructure/cli/DaemonAnswer';
import type { DaemonClient } from '../../../shared/infrastructure/cli/DaemonClient';
import { formatTable } from '../../../shared/infrastructure/cli/formatTable';

// `ripple inspect ...`: the operator's look into the store through the daemon. It changes nothing
// (ADRs 0004 and 0013).
export class InspectCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async inspectInbox(agent: string): Promise<CommandOutput> {
    const summaries = await this.readOpenMessagesFrom(agent, Maybe.none());
    const rows = summaries.map((summary) => [
      summary.readText('id'),
      summary.readText('sent_at'),
      summary.readText('from'),
      summary.readText('kind'),
      summary.readText('state'),
      summary.readText('conversation'),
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

  // The operator sees the whole inbox, so the command follows next_cursor to the last page.
  private async readOpenMessagesFrom(
    agent: string,
    cursor: Maybe<string>,
  ): Promise<DaemonAnswer[]> {
    const query = cursor.fold(
      () => '',
      (id) => `?cursor=${encodeURIComponent(id)}`,
    );
    const answer = await this.daemonClient.send(
      'GET',
      `/operator/agents/${encodeURIComponent(agent)}/inbox${query}`,
    );
    const page = answer.readObjects('messages');
    return answer.readOptionalText('next_cursor').fold(
      () => Promise.resolve(page),
      async (next) => [...page, ...(await this.readOpenMessagesFrom(agent, Maybe.some(next)))],
    );
  }

  private describeQuestion(summary: DaemonAnswer): string {
    return summary.readOptionalObject('question').fold(
      () => '',
      (question) =>
        question.readOptionalText('answer').fold(
          () => question.readText('state'),
          (answer) => `answered by ${answer}`,
        ),
    );
  }
}
