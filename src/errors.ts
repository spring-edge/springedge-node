/**
 * What happened to a request that did not succeed.
 * - invalid: stopped here before anything was sent (bad input or settings).
 * - refused: SpringEdge (or WhatsApp) refused it. Nothing was sent or charged.
 * - retry:   too many requests (HTTP 429), even after the automatic retries. Nothing was sent.
 * - unknown: no clear answer (timeout, network error, server error). It MAY have been sent: check the status, never resend blindly.
 */
export type ErrorKind = 'invalid' | 'refused' | 'retry' | 'unknown';

/**
 * Why the SMS API refused a request.
 * - account: key, balance or sender ID problem; nothing can be sent until it is fixed.
 * - promo_hours: promotional SMS only go 9 AM to 9 PM India time.
 * - message: something about this message (template mismatch, invalid number, ...).
 */
export type SmsErrorReason = 'account' | 'promo_hours' | 'message';

export interface ErrorOptions {
  code?: number | null;
  httpStatus?: number | null;
  details?: string | null;
  retryAfter?: number | null;
  smsReason?: SmsErrorReason | null;
}

/** Every error from the SDK, for SMS and WhatsApp alike. The API key never appears in the message. */
export class SpringEdgeError extends Error {
  readonly kind: ErrorKind;
  /** WhatsApp error code (e.g. 131047), or null. */
  readonly code: number | null;
  /** HTTP status of the reply, or null when there was no reply. */
  readonly httpStatus: number | null;
  /** The API's own error text, or null. */
  readonly details: string | null;
  /** Seconds SpringEdge asked to wait (Retry-After), or null. */
  readonly retryAfter: number | null;
  /** For SMS API errors: why it was refused. Null otherwise. */
  readonly smsReason: SmsErrorReason | null;

  constructor(message: string, kind: ErrorKind, opts: ErrorOptions = {}) {
    super(message);
    this.name = 'SpringEdgeError';
    this.kind = kind;
    this.code = opts.code ?? null;
    this.httpStatus = opts.httpStatus ?? null;
    this.details = opts.details ?? null;
    this.retryAfter = opts.retryAfter ?? null;
    this.smsReason = opts.smsReason ?? null;
  }

  /** True when the message was certainly not sent, so sending it another way (e.g. SMS instead of WhatsApp) cannot double up. */
  get canFallBackToSms(): boolean {
    return this.kind !== 'unknown';
  }
}

/** Bad input or settings, found before anything was sent (kind "invalid"). */
export class ValidationError extends SpringEdgeError {
  constructor(message: string) {
    super(message, 'invalid', { details: message });
    this.name = 'ValidationError';
  }
}

/** The name used by the SpringEdge WhatsApp library; the same class as SpringEdgeError. */
export const SpringEdgeWhatsAppError = SpringEdgeError;
/** The name used by the SpringEdge WhatsApp library; the same class as SpringEdgeError. */
export type SpringEdgeWhatsAppError = SpringEdgeError;
