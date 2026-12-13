// What removing an agent did, in the operator API's names (overview, Operator API).
export type AgentRemovalDto = {
  name: string;
  abandoned: number;
  // The messages held for the agent, which its removal rejected (ADR 0025).
  rejected: number;
  already_removed: boolean;
};
