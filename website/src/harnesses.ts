import { siClaude, siCursor, siGithubcopilot, siGooglegemini, siOpencode, siPi } from 'simple-icons';

// A record in docs/evidence/ of a real run through Ripple. It is what a "verified" claim links to.
type EvidenceRecord = { readonly title: string; readonly href: string };

const linkEvidence = (folder: string, title: string): EvidenceRecord => ({
  title,
  href: `https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/${folder}`,
});

const records = {
  firstIncrement: linkEvidence('first-increment', 'the Claude Code and OpenCode run'),
  ompOpenCode: linkEvidence('omp-opencode', 'the OMP and OpenCode run'),
};

// The harnesses the site names. Icons come from Simple Icons (CC0); a harness without one gets
// a monogram in the same style. Names and logos belong to their owners. A harness is verified
// once a real run through Ripple is recorded: verifiedBy lists those records, and the verified
// sentence and the verified list render from it. A guide's "Verified with <version>" line cites
// its run by hand.
export type Harness = {
  readonly name: string;
  readonly iconPath?: string;
  readonly monogram?: string;
  readonly verifiedBy?: readonly EvidenceRecord[];
};

// A verified harness has at least one record, so the verified list never shows a harness
// without a run.
type VerifiedHarness = Harness & { readonly verifiedBy: readonly [EvidenceRecord, ...EvidenceRecord[]] };

const harnesses: Readonly<Record<string, Harness>> = {
  claudeCode: { name: 'Claude Code', iconPath: siClaude.path, verifiedBy: [records.firstIncrement] },
  openCode: {
    name: 'OpenCode',
    iconPath: siOpencode.path,
    verifiedBy: [records.firstIncrement, records.ompOpenCode],
  },
  codex: { name: 'Codex', monogram: 'Cx' },
  pi: { name: 'Pi', iconPath: siPi.path },
  geminiCli: { name: 'Gemini CLI', iconPath: siGooglegemini.path },
  goose: { name: 'goose', monogram: 'g' },
  omp: { name: 'OMP', monogram: 'O', verifiedBy: [records.ompOpenCode] },
  cursor: { name: 'Cursor', iconPath: siCursor.path },
  copilotCli: { name: 'Copilot CLI', iconPath: siGithubcopilot.path },
};

const pick = (keys: string[]) => keys.map((key) => harnesses[key]).filter((harness) => harness !== undefined);

export const leftWheel = pick(['claudeCode', 'openCode', 'codex', 'pi', 'geminiCli', 'goose', 'omp', 'cursor', 'copilotCli']);
export const rightWheel = pick(['openCode', 'pi', 'claudeCode', 'goose', 'codex', 'cursor', 'geminiCli', 'copilotCli', 'omp']);
export const topRow = leftWheel;
export const bottomRow = pick(['openCode', 'goose', 'claudeCode', 'cursor', 'pi', 'copilotCli', 'codex', 'omp', 'geminiCli']);

const isVerified = (harness: Harness): harness is VerifiedHarness => (harness.verifiedBy ?? []).length > 0;
const isNotVerified = (harness: Harness) => !isVerified(harness);

export const verifiedHarnesses: readonly VerifiedHarness[] = Object.values(harnesses).filter(isVerified);
export const unverifiedHarnesses: readonly Harness[] = Object.values(harnesses).filter(isNotVerified);
