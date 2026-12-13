import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The committed public contract (ADR 0019): the e2e test proves it equals the wire and the CLI,
// so unit tests can check rules over it without a daemon.
export const contractPath = join(import.meta.dir, 'e2e', 'fixtures', 'public-contract.json');

type Schema = Record<string, unknown>;

export type ContractTool = {
  name: string;
  inputSchema: Schema;
  outputSchema: Schema;
};

export const readContractTools = (): ContractTool[] =>
  JSON.parse(readFileSync(contractPath, 'utf8')).tools;

export const readContractCodes = (): string[] =>
  JSON.parse(readFileSync(contractPath, 'utf8')).refusals.codes;

export const readContractExitCodes = (): number[] =>
  JSON.parse(readFileSync(contractPath, 'utf8')).exitCodes;

const isSchema = (value: unknown): value is Schema =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Every schema nested in this one: properties, items and the members of anyOf, the keywords
// Ripple's output schemas use.
// shortcut: oneOf, allOf, additionalProperties schemas, prefixItems and $defs are not walked; walk
// them once a tool's schema uses one.
const nested = (schema: Schema): Schema[] => {
  const children = [
    ...Object.values(isSchema(schema.properties) ? schema.properties : {}),
    schema.items,
    ...(Array.isArray(schema.anyOf) ? schema.anyOf : []),
  ].filter(isSchema);
  return [schema, ...children.flatMap(nested)];
};

const isStringEnum = (schema: Schema) =>
  Array.isArray(schema.enum) && schema.enum.some((value) => typeof value === 'string');

// ADR 0014's tool names and ADR 0017's schema rules, one line per broken rule.
export const contractProblems = (tools: ContractTool[]): string[] =>
  tools.flatMap(({ name, inputSchema, outputSchema }) => [
    ...(/^[a-z]+$/.test(name) ? [] : [`${name}: a tool name is one lowercase word`]),
    ...(inputSchema.additionalProperties === false
      ? []
      : [`${name}: the input schema must close its object`]),
    ...(outputSchema.type === 'object' ? [] : [`${name}: the output root must be an object`]),
    ...nested(outputSchema).flatMap((schema) => [
      ...(schema.additionalProperties === false
        ? [`${name}: an output schema never closes an object`]
        : []),
      ...(isStringEnum(schema) ? [`${name}: an output schema never lists a string's values`] : []),
    ]),
  ]);
