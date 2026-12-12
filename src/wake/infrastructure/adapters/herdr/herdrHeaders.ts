// The headers through which a session reports where it runs in Herdr (ADR 0022): written into
// each harness configuration, read back from each MCP request.
export const herdrHeaders = { pane: 'Ripple-Herdr-Pane', socket: 'Ripple-Herdr-Socket' } as const;
