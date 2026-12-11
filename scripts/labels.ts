// Labels as code: .github/labels.yml is the one list of the repository's labels.
//   bun scripts/labels.ts check  proves the list is well formed and declares every label an issue
//                                form applies; offline, and part of `bun run validate`.
//   bun scripts/labels.ts sync   creates or updates every declared label on GitHub with `gh`, and
//                                names the labels GitHub has that the list does not (never deletes).
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

type Label = { name: string; color: string; description: string };

const githubDir = join(import.meta.dir, '..', '.github');
const formsDir = join(githubDir, 'ISSUE_TEMPLATE');
const maxDescriptionLength = 100;

const parseYaml = async (path: string): Promise<unknown> =>
  Bun.YAML.parse(await readFile(path, 'utf8'));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toLabel = (entry: unknown): Label => {
  if (!isRecord(entry)) {
    return { name: '', color: '', description: '' };
  }
  return {
    name: String(entry.name ?? ''),
    color: String(entry.color ?? ''),
    description: String(entry.description ?? ''),
  };
};

const readDeclaredLabels = async (): Promise<Label[]> => {
  const list = await parseYaml(join(githubDir, 'labels.yml'));
  return Array.isArray(list) ? list.map(toLabel) : [];
};

const labelProblems = (labels: Label[]): string[] => {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const label of labels) {
    if (label.name === '') {
      problems.push('labels.yml: an entry has no name');
    }
    if (seen.has(label.name)) {
      problems.push(`labels.yml: "${label.name}" is declared twice`);
    }
    if (!/^[0-9a-f]{6}$/i.test(label.color)) {
      problems.push(
        `labels.yml: "${label.name}" needs a six-digit hex color, not "${label.color}"`,
      );
    }
    if (label.description.length > maxDescriptionLength) {
      problems.push(
        `labels.yml: "${label.name}" has a description over ${maxDescriptionLength} characters`,
      );
    }
    seen.add(label.name);
  }
  return problems;
};

const readFormLabels = async (): Promise<Map<string, string[]>> => {
  const forms = (await readdir(formsDir)).filter(
    (file) => /\.ya?ml$/.test(file) && !file.startsWith('config.'),
  );
  const labelsByForm = new Map<string, string[]>();
  for (const form of forms) {
    const content = await parseYaml(join(formsDir, form));
    const labels =
      isRecord(content) && Array.isArray(content.labels) ? content.labels.map(String) : [];
    labelsByForm.set(form, labels);
  }
  return labelsByForm;
};

const undeclaredFormLabels = (
  labelsByForm: Map<string, string[]>,
  declared: Set<string>,
): string[] =>
  [...labelsByForm].flatMap(([form, labels]) =>
    labels
      .filter((label) => !declared.has(label))
      .map((label) => `${form}: applies "${label}", which labels.yml does not declare`),
  );

const check = async (): Promise<number> => {
  const labels = await readDeclaredLabels();
  const declared = new Set(labels.map((label) => label.name));
  const problems = [
    ...labelProblems(labels),
    ...undeclaredFormLabels(await readFormLabels(), declared),
  ];
  for (const problem of problems) {
    console.error(problem);
  }
  if (problems.length === 0) {
    console.log(`labels: ${labels.length} declared, every issue form's labels among them`);
  }
  return problems.length === 0 ? 0 : 1;
};

const gh = async (args: string[]): Promise<string> => {
  const child = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'inherit' });
  const output = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) {
    throw new Error(`gh ${args.slice(0, 2).join(' ')} failed`);
  }
  return output;
};

const sync = async (): Promise<number> => {
  const labels = await readDeclaredLabels();
  for (const label of labels) {
    await gh([
      'label',
      'create',
      label.name,
      '--color',
      label.color,
      '--description',
      label.description,
      '--force',
    ]);
  }
  const declared = new Set(labels.map((label) => label.name));
  const existing = (
    await gh(['label', 'list', '--limit', '500', '--json', 'name', '--jq', '.[].name'])
  ).split('\n');
  const undeclared = existing.filter((name) => name !== '' && !declared.has(name));
  console.log(`labels: ${labels.length} created or updated`);
  if (undeclared.length > 0) {
    console.log(`labels on GitHub that labels.yml does not declare: ${undeclared.join(', ')}`);
  }
  return 0;
};

const command = Bun.argv[2];
if (command !== 'check' && command !== 'sync') {
  console.error('usage: bun scripts/labels.ts check|sync');
  process.exit(2);
}
// A sync pushes only a list that passes the check.
if ((await check()) !== 0) {
  process.exit(1);
}
if (command === 'sync') {
  process.exit(await sync());
}
