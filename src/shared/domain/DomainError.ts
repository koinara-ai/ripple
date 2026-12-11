export type DomainErrorType =
  | 'notFound'
  | 'validation'
  | 'conflict'
  | 'precondition'
  | 'cancelled'
  | 'other';

// The stable codes clients act on (ADR 0017). Adapters map a code to the wire, never a message.
export type RefusalCode =
  | 'invalid_argument'
  | 'token_invalid'
  | 'agent_name_taken'
  | 'agent_unknown'
  | 'agent_removed'
  | 'body_too_long'
  | 'address_unsupported'
  | 'recipient_unknown'
  | 'recipient_removed'
  | 'recipient_self'
  | 'idempotency_key_conflict'
  | 'message_unknown'
  | 'not_recipient'
  | 'not_a_question'
  | 'question_answered'
  | 'question_abandoned'
  | 'not_sender';

export type RefusalDetails = Record<string, string | number>;

export class DomainError extends Error {
  private constructor(
    readonly type: DomainErrorType,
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
    return new DomainError('notFound', code, message, details);
  }

  static createValidation(
    code: RefusalCode,
    message: string,
    details: RefusalDetails = {},
  ): DomainError {
    return new DomainError('validation', code, message, details);
  }

  static createConflict(
    code: RefusalCode,
    message: string,
    details: RefusalDetails = {},
  ): DomainError {
    return new DomainError('conflict', code, message, details);
  }
}
