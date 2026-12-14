import {
  defaultWaitSeconds,
  longestWaitSeconds,
} from '@/messaging/domain/value-objects/WaitTimeout';
import { readAgentToken } from '@/messaging/infrastructure/cli/agentTokenSource';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure, type CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';
import {
  cannotReach,
  daemonUrl,
  didNotAnswer,
  notRippleBody,
} from '@/shared/infrastructure/cli/daemonMessages';
import { escapeControls } from '@/shared/infrastructure/escapeControls';

// `ripple call`: one agent tool, called as the agent whose token it reads, with one 2026-07-28
// `tools/call` POST to the daemon's /mcp (ADR 0045). It prints the tool's JSON and exits as
// ADR 0013 says.

// The 10 s of an operator request; `wait` holds up to its own timeout, and `news` until news,
// with no cap (ADR 0044).
const requestSeconds = 10;

export type CallArguments = Record<string, unknown>;

const isWholeNumber = (value: unknown): value is number => Number.isInteger(value);

export const callTimeLimitSeconds = (tool: string, args: CallArguments): Maybe<number> => {
  if (tool === 'news') {
    return Maybe.none();
  }
  if (tool !== 'wait') {
    return Maybe.some(requestSeconds);
  }
  const asked = args.timeout_seconds;
  const held =
    isWholeNumber(asked) && asked >= 0 && asked <= longestWaitSeconds ? asked : defaultWaitSeconds;
  return Maybe.some(held + requestSeconds);
};

const protocolVersion = '2026-07-28';
const answerCapBytes = 1024 * 1024;

type Environment = Readonly<Record<string, string | undefined>>;

export type CallSettings = {
  port: number;
  version: string;
  environment: Environment;
  platform: string;
  // A test seam: the integration suite gives its rows a short limit instead of 10 s.
  timeLimit?: (tool: string, args: CallArguments) => Maybe<number>;
};

const isRecord = DaemonAnswer.isObject;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: the answer is nothing.
  }
  return undefined;
};

// The hint headers the plugin's MCP entry sends, from the same variables, so a call from the
// session's own environment keeps that session's Herdr and Claude Code hints (ADRs 0022, 0028).
const hintHeaders = (environment: Environment) => ({
  'Ripple-Herdr-Pane': environment.HERDR_PANE_ID ?? '',
  'Ripple-Herdr-Socket': environment.HERDR_SOCKET_PATH ?? '',
  'Ripple-Claude-Code-Socket': environment.CLAUDE_CODE_MESSAGING_SOCKET ?? '',
});

// What fills each header a caller can set, for the refusal of a value no header can carry.
const headerSources = new Map([
  ['mcp-name', 'the tool name'],
  ['Ripple-Herdr-Pane', 'HERDR_PANE_ID'],
  ['Ripple-Herdr-Socket', 'HERDR_SOCKET_PATH'],
  ['Ripple-Claude-Code-Socket', 'CLAUDE_CODE_MESSAGING_SOCKET'],
]);

// The answer's text, or an empty one, which no answer parses from, when it is over the cap or not
// UTF-8. Leaving the loop cancels the stream, so a body that never ends is not read on.
const readCapped = async (response: Response): Promise<string> => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Stryker disable next-line ArrayDeclaration: Bun gives only a body-less status such as 204 a null body, which fails as no Ripple body whatever the loop reads
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > answerCapBytes) {
      // Stryker disable next-line StringLiteral: any text but one JSON-RPC answer fails alike
      return '';
    }
    chunks.push(chunk);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    // Not UTF-8: the empty text below.
  }
  // Stryker disable next-line StringLiteral: any text but one JSON-RPC answer fails alike
  return '';
};

// The JSON object the one text block of a tool result holds.
const answerOf = (result: Record<string, unknown>): Maybe<Record<string, unknown>> => {
  const { content } = result;
  const block = Array.isArray(content) && content.length === 1 ? content[0] : undefined;
  if (!isRecord(block) || block.type !== 'text' || typeof block.text !== 'string') {
    return Maybe.none();
  }
  const answer = parseJson(block.text);
  return isRecord(answer) ? Maybe.some(answer) : Maybe.none();
};

// The answer as stdout prints it: the same JSON value, serialised again so that no raw CR or TAB
// is left between its tokens, with DEL, C1, bidi and line separators inside its strings written as
// \u escapes, which JSON.stringify leaves raw. One line, so the final line feed is its only control.
const printedJson = (value: unknown): string => `${escapeControls(JSON.stringify(value))}\n`;

// A header value Bun takes but the daemon's parser refuses.
const isControl = (character: string) => {
  const code = character.charCodeAt(0);
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
};

const headerCarries = (name: string, value: string) => {
  try {
    new Headers([[name, value]]);
    return true;
  } catch {
    // A value Bun refuses: the false below.
  }
  return false;
};

const refusal = (
  tool: string,
  code: unknown,
  message: unknown,
  stdout: string,
): Maybe<CommandFailure> =>
  typeof code === 'string' && typeof message === 'string'
    ? Maybe.some(
        new CommandFailure(
          `Ripple refused ${tool}: ${escapeControls(code)}: ${escapeControls(message)}`,
          1,
          stdout,
        ),
      )
    : Maybe.none();

export class CallCommandHandler {
  constructor(private readonly settings: CallSettings) {}

  async call(tool: string, args: CallArguments, tokenFile: Maybe<string>): Promise<CommandOutput> {
    const { environment, platform, timeLimit = callTimeLimitSeconds } = this.settings;
    const token = await readAgentToken({ tokenFile, environment, platform });
    const seconds = timeLimit(tool, args);
    const headers = this.headersFor(tool, token);
    const limit = seconds.fold(
      () => undefined,
      (limitSeconds) => AbortSignal.timeout(limitSeconds * 1000),
    );
    try {
      return await this.post(tool, args, headers, limit);
    } catch (error) {
      if (error instanceof CommandFailure) {
        throw error;
      }
      if (limit?.aborted) {
        throw didNotAnswer(this.baseUrl(), seconds.getOrThrow());
      }
      throw cannotReach(this.baseUrl());
    }
  }

  // Built before any connection: a value Bun refuses in a header (a line break, a character outside
  // Latin-1) is the caller's, and must not read as an unreachable daemon.
  private headersFor(tool: string, token: string): Headers {
    const values: Record<string, string> = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-method': 'tools/call',
      'mcp-name': tool,
      'mcp-protocol-version': protocolVersion,
      ...hintHeaders(this.settings.environment),
    };
    for (const [name, value] of Object.entries(values)) {
      // Bun accepts most control characters in a header; the daemon's parser refuses the request.
      if (Array.from(value).some(isControl) || !headerCarries(name, value)) {
        throw new CommandFailure(
          `ripple call cannot send ${headerSources.get(name) ?? name} in an HTTP header: nothing was sent.`,
          1,
        );
      }
    }
    return new Headers(values);
  }

  private async post(
    tool: string,
    args: CallArguments,
    headers: Headers,
    limit: AbortSignal | undefined,
  ): Promise<CommandOutput> {
    const response = await fetch(`${this.baseUrl()}/mcp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        // Each call is an exchange of its own over a stateless endpoint, so one id serves.
        id: 1,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: args,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': protocolVersion,
            'io.modelcontextprotocol/clientInfo': {
              name: 'ripple',
              version: this.settings.version,
            },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
      signal: limit ?? null,
      // A redirect would carry the token elsewhere: it is a failure, never followed.
      redirect: 'manual',
      // Bun's fetch honours proxy variables even for 127.0.0.1: the daemon is reached directly.
      proxy: false,
      // A new connection each time: a reused one stays with whoever accepted it.
      // Stryker disable next-line BooleanLiteral: each process sends one request, so no connection is reused
      keepalive: false,
      // Never printed, whatever BUN_CONFIG_VERBOSE_FETCH says: the request carries the token.
      // Stryker disable next-line BooleanLiteral: Bun prints natively, which a spy on process.stderr cannot see (measured); the e2e "prints no request where Bun is asked to log every fetch" kills it by hand mutant
      verbose: false,
      // `news` is held until news: Bun's idle timeout would end it as an error.
      // Stryker disable next-line BooleanLiteral: Bun's own timeout ends a silent fetch after about 360 s (measured on Bun 1.4.5), past any test's budget
      timeout: false,
    });
    return this.outputOf(tool, response.status, await readCapped(response));
  }

  // A result prints its text; a refusal prints its JSON too: the tool's, or a JSON-RPC error with
  // Ripple's code, whatever its status, as a refused token (401) or the daemon's own failure (500).
  private outputOf(tool: string, status: number, body: string): CommandOutput {
    const message = parseJson(body);
    if (!isRecord(message) || message.jsonrpc !== '2.0') {
      throw this.notRippleBody(status);
    }
    const { result, error } = message;
    if (status === 200 && isRecord(result)) {
      return this.resultOf(tool, status, result);
    }
    if (isRecord(error)) {
      this.refuseOnError(tool, status, error);
    }
    throw this.notRippleBody(status);
  }

  private resultOf(tool: string, status: number, result: Record<string, unknown>): CommandOutput {
    const answer = answerOf(result).fold(
      () => {
        throw this.notRippleBody(status);
      },
      (read) => read,
    );
    if (result.isError !== true) {
      return { stdout: printedJson(answer), stderr: '' };
    }
    const refused = isRecord(answer.error) ? answer.error : {};
    throw refusal(tool, refused.code, refused.message, printedJson(answer)).fold(
      () => this.notRippleBody(status),
      (failure) => failure,
    );
  }

  // With Ripple's code it prints like a tool's refusal; without one, as for an unknown tool on a
  // 200, only its message.
  private refuseOnError(tool: string, status: number, error: Record<string, unknown>): void {
    const { message, data } = error;
    const code = isRecord(data) ? data.code : undefined;
    refusal(tool, code, message, printedJson({ error: { code, message } })).fold(
      () => undefined,
      (failure) => {
        throw failure;
      },
    );
    if (status === 200 && typeof message === 'string') {
      throw new CommandFailure(`Ripple refused ${tool}: ${escapeControls(message)}`, 1);
    }
  }

  private baseUrl(): string {
    return daemonUrl(this.settings.port);
  }

  private notRippleBody(status: number): CommandFailure {
    return notRippleBody(this.baseUrl(), status);
  }
}
