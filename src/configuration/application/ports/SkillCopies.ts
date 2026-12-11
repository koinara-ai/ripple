// The copies of the agent skill in skill folders, as `ripple skill install` writes them (ADR 0007).
export interface SkillCopies {
  isCurrent(folder: string): Promise<boolean>;
  install(folder: string): Promise<void>;
}
