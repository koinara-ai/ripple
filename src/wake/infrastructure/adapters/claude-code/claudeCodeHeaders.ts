// The header through which a Claude Code session reports its inbox socket (ADR 0028): its
// headersHelper prints it, and each MCP request carries it.
export const claudeCodeHeaders = { socket: 'Ripple-Claude-Code-Socket' } as const;
