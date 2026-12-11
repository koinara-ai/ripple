// Curated transcripts for the real-run evidence. Raw harness transcripts carry the operator's
// personal setup (skills, plugins, account and usage events), so only an allowlist is ever
// published: what each agent said, its Ripple tool calls, and its actions in the workspace.

type Event = Record<string, unknown>;

const longest = 1200;

// A session stopped at its time limit can leave its last line cut short: a line that does not parse
// is not an event.
const parseLine = (line: string): Event[] => {
  try {
    return [JSON.parse(line) as Event];
  } catch {
    return [];
  }
};

const parseLines = (raw: string): Event[] =>
  raw
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .flatMap(parseLine);

const truncate = (text: string): string =>
  text.length <= longest
    ? text
    : `${text.slice(0, longest)}\n… (${text.length - longest} more characters)`;

const fence = (text: string): string => `\`\`\`text\n${truncate(text.trimEnd())}\n\`\`\``;

const asRecord = (value: unknown): Event =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Event) : {};

const asList = (value: unknown): Event[] => (Array.isArray(value) ? value.map(asRecord) : []);

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : asList(content)
        .map((item) => (typeof item.text === 'string' ? item.text : ''))
        .join('\n');

// Only results of Ripple tools and of the shell are shown; other tool results stay private.
const isPublishedResult = (tool: string) => tool.startsWith('mcp__ripple__') || tool === 'Bash';

const renderAssistantItems = (items: Event[], agent: string, toolNames: Map<string, string>) =>
  items.flatMap((item) => {
    if (item.type === 'text' && typeof item.text === 'string') {
      return [`**${agent}:** ${item.text.trim()}`];
    }
    if (item.type === 'tool_use' && typeof item.name === 'string') {
      toolNames.set(String(item.id), item.name);
      return [describeClaudeToolUse(item.name, asRecord(item.input))];
    }
    return [];
  });

const renderToolResults = (items: Event[], toolNames: Map<string, string>) =>
  items
    .filter((item) => item.type === 'tool_result')
    .filter((item) => isPublishedResult(toolNames.get(String(item.tool_use_id)) ?? ''))
    .map((item) => fence(textOf(item.content)));

const renderClaudeEvent = (event: Event, agent: string, toolNames: Map<string, string>) => {
  const items = asList(asRecord(event.message).content);
  if (event.type === 'assistant') {
    return renderAssistantItems(items, agent, toolNames);
  }
  if (event.type === 'user') {
    return renderToolResults(items, toolNames);
  }
  if (event.type === 'result' && typeof event.result === 'string') {
    return [`**${agent}, final report:** ${event.result.trim()}`];
  }
  return [];
};

// Claude Code `--output-format stream-json`: assistant messages, tool uses and their results.
// System, rate-limit and other events are never rendered.
export const renderClaudeCodeTranscript = (raw: string, agent: string): string => {
  const toolNames = new Map<string, string>();
  return parseLines(raw)
    .flatMap((event) => renderClaudeEvent(event, agent, toolNames))
    .join('\n\n');
};

const describeClaudeToolUse = (name: string, input: Event): string => {
  if (name.startsWith('mcp__ripple__')) {
    return `→ ripple \`${name.slice('mcp__ripple__'.length)}\` ${JSON.stringify(input)}`;
  }
  if (name === 'Bash') {
    return `→ shell \`${String(input.command)}\``;
  }
  if (name === 'Read') {
    return `→ reads \`${String(input.file_path)}\``;
  }
  if (name === 'Skill') {
    return `→ loads the skill \`${String(input.skill ?? input.name ?? '')}\``;
  }
  return `→ uses ${name}`;
};

// OpenCode `--format json`: text parts and tool parts (code mode calls tools.ripple.* in `execute`).
export const renderOpenCodeTranscript = (raw: string, agent: string): string =>
  parseLines(raw)
    .map((event) => asRecord(event.part))
    .flatMap((part) => {
      if (part.type === 'text' && typeof part.text === 'string') {
        return [`**${agent}:** ${part.text.trim()}`];
      }
      if (part.type === 'tool' && typeof part.tool === 'string') {
        return describeOpenCodeTool(part.tool, asRecord(part.state));
      }
      return [];
    })
    .join('\n\n');

const describeOpenCodeTool = (tool: string, state: Event): string[] => {
  const input = asRecord(state.input);
  const output = typeof state.output === 'string' ? state.output : String(state.error ?? '');
  if (tool === 'execute') {
    const code = String(input.code ?? '');
    // A `search` lists every tool the harness knows, the operator's own included: never published.
    const shown = code.includes('search(') ? '(tool listing omitted)' : output;
    return [`→ runs code\n${fence(code)}`, fence(shown)];
  }
  if (tool === 'shell') {
    return [`→ shell \`${String(input.command)}\``, fence(output)];
  }
  if (tool === 'skill') {
    return [`→ loads the skill \`${String(input.id ?? '')}\``];
  }
  if (tool === 'read' || tool === 'write' || tool === 'edit') {
    return [`→ ${tool}s \`${String(input.path ?? input.filePath ?? '')}\``];
  }
  return [`→ uses ${tool}`];
};

export const renderOmpTranscript = (raw: string, agent: string): string => {
  const events = parseLines(raw);
  const outputs = shellOutputs(events);
  return events.flatMap((event) => renderOmpEvent(event, agent, outputs)).join('\n\n');
};

// OMP runs tool calls in parallel, so each shell output is paired with its call by id. Only the
// shell's output is published; other tool results stay private.
const shellOutputs = (events: Event[]): Map<string, string> =>
  new Map(
    events
      .filter((event) => event.type === 'tool_execution_end' && event.toolName === 'bash')
      .map((event) => [String(event.toolCallId ?? ''), textOf(asRecord(event.result).content)]),
  );

const renderOmpEvent = (event: Event, agent: string, outputs: Map<string, string>): string[] => {
  if (event.type === 'message_end') {
    return renderOmpMessage(asRecord(event.message), agent);
  }
  if (event.type !== 'tool_execution_start' || typeof event.toolName !== 'string') {
    return [];
  }
  const output = outputs.get(String(event.toolCallId ?? ''));
  const shown = event.toolName === 'bash' && output !== undefined ? [fence(output)] : [];
  return [describeOmpTool(event.toolName, asRecord(event.args)), ...shown];
};

// The assistant's words only: the prompt, the model and the usage stay out.
const renderOmpMessage = (message: Event, agent: string): string[] => {
  const text = textOf(message.content).trim();
  return message.role === 'assistant' && text !== '' ? [`**${agent}:** ${text}`] : [];
};

const describeOmpTool = (tool: string, args: Event): string => {
  const path = String(args.path ?? '');
  if (tool === 'read' && path.startsWith('skill://')) {
    return `→ loads the skill \`${path.slice('skill://'.length)}\``;
  }
  if (tool === 'read' || tool === 'write' || tool === 'edit') {
    return `→ ${tool}s \`${path}\``;
  }
  if (tool === 'bash') {
    return `→ shell \`${String(args.command ?? '')}\``;
  }
  return `→ uses ${tool}`;
};

// `bun scripts/transcripts.ts <coordinator.jsonl> <builder.jsonl>` prints both curated transcripts.
if (import.meta.main) {
  const [coordinatorPath, builderPath] = process.argv.slice(2);
  if (coordinatorPath !== undefined) {
    console.log(renderClaudeCodeTranscript(await Bun.file(coordinatorPath).text(), 'coordinator'));
  }
  if (builderPath !== undefined) {
    console.log(renderOpenCodeTranscript(await Bun.file(builderPath).text(), 'builder'));
  }
}
