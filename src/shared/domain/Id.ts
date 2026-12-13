// The identity of a record that never reaches the wire, drawn at random when it is written
// (ADR 0025), so it needs no format of its own, unlike a message id (ADR 0018).
export class Id {
  private constructor(readonly value: string) {}

  static generate(): Id {
    return new Id(crypto.randomUUID());
  }

  static fromPrimitives(value: string): Id {
    return new Id(value);
  }

  toPrimitives(): string {
    return this.value;
  }
}
