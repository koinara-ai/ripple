// The reference page of ripple.toml has one entry per key of its schema, in the schema's order,
// and no entry for a key that does not exist. The entry file is ./check-configuration-reference.ts.

type Property = {
  readonly type?: string;
  readonly properties?: Record<string, Property>;
  readonly items?: Property;
};

export type Schema = { readonly properties?: Record<string, Property> };

const headingOf = (key: string, property: Property): string => {
  if (property.type === 'object') {
    return `## \`[${key}]\``;
  }
  if (property.type === 'array' && property.items?.type === 'object') {
    return `## \`[[${key}]]\``;
  }
  return `## \`${key}\``;
};

const expectedEntries = (schema: Schema): string[] =>
  Object.entries(schema.properties ?? {}).flatMap(([key, property]) => [
    headingOf(key, property),
    ...Object.keys(property.properties ?? property.items?.properties ?? {}).map(
      (nested) => `### \`${nested}\``,
    ),
  ]);

const pageEntries = (page: string): string[] =>
  page.split('\n').filter((line) => /^#{2,3} `/.test(line));

export const referenceProblems = (schema: Schema, page: string): string[] => {
  const expected = expectedEntries(schema);
  const found = pageEntries(page);
  const missing = expected
    .filter((entry) => !found.includes(entry))
    .map((entry) => `The page has no entry ${entry}.`);
  const unknown = found
    .filter((entry) => !expected.includes(entry))
    .map((entry) => `The page has an entry ${entry}, which names no key.`);
  const outOfOrder =
    missing.length === 0 && unknown.length === 0 && found.join('\n') !== expected.join('\n')
      ? [`The entries are not in the order of the schema: ${expected.join(', ')}.`]
      : [];
  return [...missing, ...unknown, ...outOfOrder];
};
