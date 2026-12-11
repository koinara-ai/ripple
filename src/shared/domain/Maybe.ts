// An optional value without null or undefined in return types (design principles: Maybe for optionals).
export class Maybe<Value> {
  private constructor(private readonly value: Value | undefined) {}

  static some<Value>(value: Value): Maybe<Value> {
    return new Maybe(value);
  }

  static none<Value>(): Maybe<Value> {
    return new Maybe<Value>(undefined);
  }

  static fromNullable<Value>(value: Value | null | undefined): Maybe<Value> {
    return value === null || value === undefined ? Maybe.none() : Maybe.some(value);
  }

  isSome(): boolean {
    return this.value !== undefined;
  }

  isNone(): boolean {
    return this.value === undefined;
  }

  map<Mapped>(transform: (value: Value) => Mapped): Maybe<Mapped> {
    return this.value === undefined ? Maybe.none() : Maybe.some(transform(this.value));
  }

  fold<Folded>(onNone: () => Folded, onSome: (value: Value) => Folded): Folded {
    return this.value === undefined ? onNone() : onSome(this.value);
  }

  getOrThrow(): Value {
    if (this.value === undefined) {
      throw new Error('Read an empty Maybe');
    }
    return this.value;
  }
}
