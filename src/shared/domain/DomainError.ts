// The stable codes clients act on (ADR 0017). Adapters map a code to the wire, never a message.
export const refusalCodes = [
  'invalid_argument',
  'token_invalid',
  'agent_name_taken',
  'agent_unknown',
  'agent_removed',
  'body_too_long',
  'address_unsupported',
  'recipient_unknown',
  'recipient_removed',
  'recipient_self',
  'recipient_not_contact',
  'idempotency_key_conflict',
  'message_unknown',
  'not_recipient',
  'not_a_question',
  'question_answered',
  'question_abandoned',
  'not_sender',
  'wake_not_bound',
  'message_refused',
  'hook_failed',
  'answer_held',
  'message_not_held',
  'message_withheld',
] as const;

export type RefusalCode = (typeof refusalCodes)[number];

export type RefusalDetails = Record<string, string | number>;

export class DomainError extends Error {
  private constructor(
    readonly code: RefusalCode,
    message: string,
    readonly details: RefusalDetails,
  ) {
    super(message);
    this.name = 'DomainError';
  }

  static createNotFound(
    code: RefusalCode,
    message: string,
    details: RefusalDetails = {},
  ): DomainError {
    return new DomainError(code, message, details);
  }

  static createValidation(
    code: RefusalCode,
    message: string,
    details: RefusalDetails = {},
  ): DomainError {
    return new DomainError(code, message, details);
  }

  static createConflict(
    code: RefusalCode,
    message: string,
    details: RefusalDetails = {},
  ): DomainError {
    return new DomainError(code, message, details);
  }

  // The same refusal, code and details kept, worded for another reader.
  reworded(message: string): DomainError {
    return new DomainError(this.code, message, this.details);
  }
}
