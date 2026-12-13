import type { AuditEvents } from '@/messaging/application/ports/AuditEvents';

// A stub of the audit events for the use cases that never hand them a failure. Tests spy on failed.
export class QuietAuditEvents implements AuditEvents {
  failed(): void {}
}
