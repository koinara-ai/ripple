// What a tool may need of its call beyond the caller: the token it came with, which every tool
// that writes checks again (AgentLookupService.checkCaller), and the client's abort, which
// ends the call (ADR 0008).
export type ToolCall = { token: string; abort: AbortSignal };
