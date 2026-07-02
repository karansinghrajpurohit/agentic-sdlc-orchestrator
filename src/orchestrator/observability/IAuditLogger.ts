/**
 * IAuditLogger: contract for append-only audit trail logging.
 * Defined as an interface so tests can inject a no-op implementation.
 */
export interface IAuditLogger {
  /** Records a named event with arbitrary structured metadata */
  logEvent(eventType: string, metadata: Record<string, unknown>): void;

  /** Flushes any buffered entries and closes the log */
  close(): void;
}
