import { Maybe } from '@/shared/domain/Maybe';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';
import type { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { formatColumns, formatTable } from '@/shared/infrastructure/cli/formatTable';

// `ripple inspect ...`: the operator's look into the store through the daemon. It changes nothing
// (ADRs 0004 and 0013).
export class InspectCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async inspectInbox(agent: string): Promise<CommandOutput> {
    const summaries = await this.readEveryPage(
      `/operator/agents/${encodeURIComponent(agent)}/inbox`,
      [],
      Maybe.none(),
    );
    const rows = this.toRows(summaries, ['id', 'sent_at', 'from', 'kind', 'state', 'conversation']);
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
    const summaries = await this.readEveryPage(
      `/operator/agents/${encodeURIComponent(agent)}/search`,
      criteria,
      Maybe.none(),
    );
    const rows = this.toRows(summaries, [
      'id',
      'sent_at',
      'from',
      'to',
      'kind',
      'state',
      'conversation',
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

  // One `label  value` line per field that has a value, a blank line, then the body as stored.
  async inspectMessage(id: string): Promise<CommandOutput> {
    const answer = await this.daemonClient.send(
      'GET',
      `/operator/messages/${encodeURIComponent(id)}`,
    );
    const message = answer.readObject('message');
    const fields: [string, Maybe<string>][] = [
      ['id', Maybe.some(message.readText('id'))],
      ['kind', Maybe.some(message.readText('kind'))],
      ['from', Maybe.some(message.readText('from'))],
      ['to', Maybe.some(message.readText('to'))],
      ['conversation', Maybe.some(message.readText('conversation'))],
      ['reply to', message.readOptionalText('reply_to')],
      ['sent at', Maybe.some(message.readText('sent_at'))],
      ['state', Maybe.some(message.readText('state'))],
      ['read at', answer.readOptionalText('read_at')],
      ['acknowledged at', answer.readOptionalText('acknowledged_at')],
      [
        'question',
        message.readOptionalObject('question').map((question) => this.describeQuestion(question)),
      ],
      ['idempotency key', answer.readOptionalText('idempotency_key')],
    ];
    const lines = fields.flatMap(([label, value]) =>
      value.fold(
        () => [],
        (text) => [[label, text]],
      ),
    );
    return { stdout: `${formatColumns(lines)}\n${message.readText('body')}\n`, stderr: '' };
  }

  // The operator sees the whole listing, so the command follows next_cursor to the last page.
  private async readEveryPage(
    path: string,
    parameters: [string, string][],
    cursor: Maybe<string>,
  ): Promise<DaemonAnswer[]> {
    const pageParameters = cursor.fold(
      () => parameters,
      (id): [string, string][] => [...parameters, ['cursor', id]],
    );
    const query = new URLSearchParams(pageParameters).toString();
    const answer = await this.daemonClient.send('GET', query === '' ? path : `${path}?${query}`);
    const page = answer.readObjects('messages');
    return answer.readOptionalText('next_cursor').fold(
      () => Promise.resolve(page),
      async (next) => [...page, ...(await this.readEveryPage(path, parameters, Maybe.some(next)))],
    );
  }

  // One row per summary: the given fields, then the question's state, empty for other kinds.
  private toRows(summaries: DaemonAnswer[], fields: string[]): string[][] {
    return summaries.map((summary) => [
      ...fields.map((field) => summary.readText(field)),
      summary.readOptionalObject('question').fold(
        () => '',
        (question) => this.describeQuestion(question),
      ),
    ]);
  }

  private describeQuestion(question: DaemonAnswer): string {
    return question.readOptionalText('answer').fold(
      () => question.readText('state'),
      (answer) => `answered by ${answer}`,
    );
  }
}
