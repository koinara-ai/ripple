export type AgentStatus = 'active' | 'removed';

// An agent as the daemon lists it. A removed agent keeps its name forever (ADR 0001).
export type RegisteredAgent = { readonly name: string; readonly status: AgentStatus };
