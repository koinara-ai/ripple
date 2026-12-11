// What a tool may need of its call beyond the caller: the token it came with, which a wait checks
// again while it holds the call, and the client's abort, which ends the call (ADR 0008).
export type ToolCall = { token: string; abort: AbortSignal };
