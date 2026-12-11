// What removing an agent did, in the operator API's names (overview, Operator API).
export type AgentRemovalDto = {
  name: string;
  abandoned: number;
  already_removed: boolean;
};
