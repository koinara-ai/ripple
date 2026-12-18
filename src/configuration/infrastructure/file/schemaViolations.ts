// Validates a value against a JSON Schema, and words each violation for someone who reads TOML
// (ADR 0024): tables, not objects, and paths written as in the file, such as agent[1].harness.

export type SchemaViolation = { path: (string | number)[]; message: string };

type Schema = Record<string, unknown>;

type Path = (string | number)[];

const typeNames: Record<string, string> = {
  array: 'an array',
  boolean: 'true or false',
  integer: 'an integer',
  object: 'a table',
  string: 'a string',
};

// TOML dates parse as Date objects, which are objects but never tables.
const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const hasType = (value: unknown, type: unknown): boolean => {
  if (type === 'integer') {
    return Number.isInteger(value);
  }
  if (type === 'array') {
    return Array.isArray(value);
  }
  if (type === 'string') {
    return typeof value === 'string';
  }
  if (type === 'boolean') {
    return typeof value === 'boolean';
  }
  return isTable(value);
};

const formatPath = (path: Path): string =>
  path
    .map((segment, index) => {
      if (typeof segment === 'number') {
        return `[${segment}]`;
      }
      return index === 0 ? segment : `.${segment}`;
    })
    .join('');

const joinAsAlternatives = (words: string[]): string =>
  // Stryker disable next-line StringLiteral: a list of fewer than two words has no separator to show
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;

type Check = (schema: Schema, value: unknown, path: Path) => SchemaViolation[];

const tableOf = (value: unknown): Record<string, unknown> => (isTable(value) ? value : {});

const propertiesOf = (schema: Schema) => (schema.properties ?? {}) as Record<string, Schema>;

const missingKeys: Check = (schema, value, path) =>
  ((schema.required ?? []) as string[])
    .filter((key) => !Object.hasOwn(tableOf(value), key))
    .map((key) => ({
      path: [...path, key],
      message: `Missing key ${formatPath([...path, key])}.`,
    }));

const unknownKeys: Check = (schema, value, path) => {
  const known = Object.keys(propertiesOf(schema));
  if (schema.additionalProperties !== false) {
    return [];
  }
  return Object.keys(tableOf(value))
    .filter((key) => !known.includes(key))
    .map((key) => ({
      path: [...path, key],
      message: `Unknown key ${formatPath([...path, key])}: use ${joinAsAlternatives(known)}.`,
    }));
};

const itemViolations: Check = (schema, value, path) => {
  const itemSchema = schema.items as Schema | undefined;
  if (itemSchema === undefined || !Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item, index) => violationsAt(itemSchema, item, [...path, index]));
};

const propertyViolations: Check = (schema, value, path) => {
  const table = tableOf(value);
  return Object.entries(propertiesOf(schema)).flatMap(([key, propertySchema]) =>
    Object.hasOwn(table, key) ? violationsAt(propertySchema, table[key], [...path, key]) : [],
  );
};

const constantViolation: Check = (schema, value, path) =>
  'const' in schema && value !== schema.const
    ? [{ path, message: `${formatPath(path)} must be ${JSON.stringify(schema.const)}.` }]
    : [];

const enumerationViolation: Check = (schema, value, path) => {
  const allowed = (schema.enum ?? [value]) as unknown[];
  if (allowed.includes(value)) {
    return [];
  }
  const values = allowed.map((each) => JSON.stringify(each));
  return [{ path, message: `${formatPath(path)} must be ${joinAsAlternatives(values)}.` }];
};

const boundViolations: Check = (schema, value, path) => {
  if (typeof value !== 'number') {
    return [];
  }
  const tooLow = typeof schema.minimum === 'number' && value < schema.minimum;
  const tooHigh = typeof schema.maximum === 'number' && value > schema.maximum;
  return [
    ...(tooLow
      ? [{ path, message: `${formatPath(path)} must be at least ${schema.minimum}.` }]
      : []),
    ...(tooHigh
      ? [{ path, message: `${formatPath(path)} must be at most ${schema.maximum}.` }]
      : []),
  ];
};

const lengthViolation: Check = (schema, value, path) =>
  typeof value === 'string' &&
  typeof schema.minLength === 'number' &&
  value.length < schema.minLength
    ? [{ path, message: `${formatPath(path)} must not be empty.` }]
    : [];

// JSON Schema patterns are ECMA-262 regular expressions, so RegExp reads them as they are.
const patternViolation: Check = (schema, value, path) =>
  typeof value === 'string' &&
  typeof schema.pattern === 'string' &&
  !new RegExp(schema.pattern, 'u').test(value)
    ? [{ path, message: `${formatPath(path)} ${schema.patternErrorMessage}.` }]
    : [];

const shortArrayViolation: Check = (schema, value, path) => {
  const least = Number(schema.minItems ?? 0);
  if (!Array.isArray(value) || value.length >= least) {
    return [];
  }
  const need = least === 1 ? 'not be empty' : `hold at least ${least} items`;
  return [{ path, message: `${formatPath(path)} must ${need}.` }];
};

// shortcut: === compares scalars only, so two equal tables or arrays never count as a repeat;
// compare them deeply when a schema puts uniqueItems on items that are not scalars.
const repeatedItemViolation: Check = (schema, value, path) => {
  const repeated = Array.isArray(value)
    ? value.find((item, index) => value.indexOf(item) < index)
    : undefined;
  return schema.uniqueItems === true && repeated !== undefined
    ? [{ path, message: `${formatPath(path)} must not repeat ${JSON.stringify(repeated)}.` }]
    : [];
};

const forbiddenConstantViolation: Check = (schema, value, path) => {
  const forbidden = (schema.not ?? {}) as Schema;
  return 'const' in forbidden && value === forbidden.const
    ? [{ path, message: `${formatPath(path)} must not be ${JSON.stringify(forbidden.const)}.` }]
    : [];
};

const checks: Check[] = [
  constantViolation,
  forbiddenConstantViolation,
  patternViolation,
  lengthViolation,
  enumerationViolation,
  boundViolations,
  shortArrayViolation,
  repeatedItemViolation,
  missingKeys,
  unknownKeys,
  itemViolations,
  propertyViolations,
];

// Annotations, and the assertions the checks above implement. A schema that uses anything else
// would ask for a check that silently never runs, so it is refused.
const knownKeywords = [
  '$schema',
  '$id',
  'title',
  'description',
  'patternErrorMessage',
  'type',
  'properties',
  'additionalProperties',
  'required',
  'items',
  'const',
  'enum',
  'minimum',
  'maximum',
  'minLength',
  'pattern',
  'not',
  'anyOf',
  'minItems',
  'uniqueItems',
];

const alternativesOf = (schema: Schema) => (schema.anyOf ?? []) as Schema[];

const refuseUnknownKeywords = (schema: Schema): void => {
  const unknown = Object.keys(schema).find((keyword) => !knownKeywords.includes(keyword));
  if (unknown !== undefined) {
    throw new Error(`The schema uses ${unknown}, which this validator does not check.`);
  }
  if (schema.type !== undefined && !(String(schema.type) in typeNames)) {
    throw new Error(
      `The schema uses type ${String(schema.type)}, which this validator does not check.`,
    );
  }
  const subschemas = [
    ...Object.values(propertiesOf(schema)),
    ...(schema.items === undefined ? [] : [schema.items as Schema]),
    ...(schema.not === undefined ? [] : [schema.not as Schema]),
    ...alternativesOf(schema),
  ];
  for (const subschema of subschemas) {
    refuseUnknownKeywords(subschema);
  }
};

// A value one alternative accepts has no violation. Otherwise it gets the violations of the first
// alternative of its type (one with no type is of every type), which say what is wrong with it,
// or, of none, one naming every type.
const alternativeViolations: Check = (schema, value, path) => {
  const alternatives = alternativesOf(schema);
  if (alternatives.length === 0) {
    return [];
  }
  const checked = alternatives.map((alternative) => ({
    type: alternative.type,
    violations: violationsAt(alternative, value, path),
  }));
  if (checked.some(({ violations }) => violations.length === 0)) {
    return [];
  }
  const ofItsType = checked.find(({ type }) => type === undefined || hasType(value, type));
  if (ofItsType !== undefined) {
    return ofItsType.violations;
  }
  // Every alternative has a type here, and refuseUnknownKeywords refuses one typeNames lacks.
  const types = checked.map(({ type }) => String(typeNames[String(type)]));
  return [{ path, message: `${formatPath(path)} must be ${joinAsAlternatives(types)}.` }];
};

// A value of the wrong type gets that one violation: its other checks would only repeat it.
const violationsAt: Check = (schema, value, path) => {
  if (schema.type !== undefined && !hasType(value, schema.type)) {
    return [{ path, message: `${formatPath(path)} must be ${typeNames[String(schema.type)]}.` }];
  }
  return [...checks, alternativeViolations].flatMap((check) => check(schema, value, path));
};

export const findSchemaViolations = (schema: object, value: unknown): SchemaViolation[] => {
  refuseUnknownKeywords(schema as Schema);
  return violationsAt(schema as Schema, value, []);
};
