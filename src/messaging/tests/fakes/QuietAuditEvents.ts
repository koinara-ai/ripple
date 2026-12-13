import type { AuditEvents } from '@/messaging/application/ports/AuditEvents';

// A stub of the audit events for the tests that observe neither events nor failures.
export class QuietAuditEvents implements AuditEvents {
  publish(): void {}

  failed(): void {}
}
