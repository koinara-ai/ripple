import { MessageId } from './MessageId';

export class MessageIds {
  private constructor(private readonly ids: MessageId[]) {}

  static create(values: string[], _limit: number): MessageIds {
    return new MessageIds(values.map((value) => MessageId.create(value, 'ids')));
  }

  list(): MessageId[] {
    return [...this.ids];
  }
}
