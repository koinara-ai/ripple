// An agent's contacts as the operator reads them, in name order, and whether it is scoped: a
// scoped agent with none reaches no other agent (ADR 0042).
export type ContactsDto = {
  name: string;
  scoped: boolean;
  contacts: string[];
};
