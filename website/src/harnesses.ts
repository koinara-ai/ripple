import { siClaude, siCursor, siGithubcopilot, siGooglegemini, siOpencode, siPi } from 'simple-icons';

// The harnesses the landing names. Icons come from Simple Icons (CC0); a harness without one gets
// a monogram in the same style. Names and logos belong to their owners.
export type Harness = { name: string; iconPath?: string; monogram?: string };

export const harnesses: Record<string, Harness> = {
  claudeCode: { name: 'Claude Code', iconPath: siClaude.path },
  openCode: { name: 'OpenCode', iconPath: siOpencode.path },
  codex: { name: 'Codex', monogram: 'Cx' },
  pi: { name: 'Pi', iconPath: siPi.path },
  geminiCli: { name: 'Gemini CLI', iconPath: siGooglegemini.path },
  goose: { name: 'goose', monogram: 'g' },
  omp: { name: 'OMP', monogram: 'O' },
  cursor: { name: 'Cursor', iconPath: siCursor.path },
  copilotCli: { name: 'Copilot CLI', iconPath: siGithubcopilot.path },
};

const pick = (keys: string[]) => keys.map((key) => harnesses[key]).filter((harness) => harness !== undefined);

export const leftWheel = pick(['claudeCode', 'openCode', 'codex', 'pi', 'geminiCli', 'goose', 'omp', 'cursor', 'copilotCli']);
export const rightWheel = pick(['openCode', 'pi', 'claudeCode', 'goose', 'codex', 'cursor', 'geminiCli', 'copilotCli', 'omp']);
export const topRow = leftWheel;
export const bottomRow = pick(['openCode', 'goose', 'claudeCode', 'cursor', 'pi', 'copilotCli', 'codex', 'omp', 'geminiCli']);
