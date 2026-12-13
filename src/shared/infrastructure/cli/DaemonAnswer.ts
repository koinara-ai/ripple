import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from './CommandFailure';

// A Ripple answer of the daemon, or one object inside it, and the fields a command reads from it.
// A field that is missing or of another type means the daemon did not answer as Ripple does.

export type AnswerOrigin = { baseUrl: string; status: number };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export class DaemonAnswer {
  constructor(
    private readonly fields: Record<string, unknown>,
    private readonly origin: AnswerOrigin,
  ) {}

  static isObject(value: unknown): value is Record<string, unknown> {
    return isObject(value);
  }

  readText(field: string): string {
    const value = this.fields[field];
    if (typeof value !== 'string') {
      throw this.notRippleBody();
    }
    return value;
  }

  readOneOf<Value extends string>(field: string, values: Value[]): Value {
    const value = this.readText(field);
    const known = values.find((candidate) => candidate === value);
    if (known === undefined) {
      throw this.notRippleBody();
    }
    return known;
  }

  readNumber(field: string): number {
    const value = this.fields[field];
    if (typeof value !== 'number') {
      throw this.notRippleBody();
    }
    return value;
  }

  readBoolean(field: string): boolean {
    const value = this.fields[field];
    if (typeof value !== 'boolean') {
      throw this.notRippleBody();
    }
    return value;
  }

  readTexts(field: string): string[] {
    const value = this.fields[field];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
      throw this.notRippleBody();
    }
    return value;
  }

  readObjects(field: string): DaemonAnswer[] {
    const value = this.fields[field];
    if (!Array.isArray(value) || !value.every(isObject)) {
      throw this.notRippleBody();
    }
    return value.map((object) => new DaemonAnswer(object, this.origin));
  }

  readObject(field: string): DaemonAnswer {
    return this.readOptionalObject(field).fold(
      () => {
        throw this.notRippleBody();
      },
      (object) => object,
    );
  }

  readOptionalText(field: string): Maybe<string> {
    return this.fields[field] === undefined ? Maybe.none() : Maybe.some(this.readText(field));
  }

  readOptionalTexts(field: string): Maybe<string[]> {
    return this.fields[field] === undefined ? Maybe.none() : Maybe.some(this.readTexts(field));
  }

  readOptionalObject(field: string): Maybe<DaemonAnswer> {
    const value = this.fields[field];
    if (value === undefined) {
      return Maybe.none();
    }
    if (!isObject(value)) {
      throw this.notRippleBody();
    }
    return Maybe.some(new DaemonAnswer(value, this.origin));
  }

  private notRippleBody(): CommandFailure {
    return new CommandFailure(
      `The Ripple daemon at ${this.origin.baseUrl} answered HTTP ${this.origin.status} without a Ripple body.`,
      1,
    );
  }
}
