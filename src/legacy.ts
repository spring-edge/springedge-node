import { SpringEdgeError, ValidationError } from './errors.js';
import { sendSmsRaw, SmsClient } from './sms/client.js';
import { Transport } from './transport.js';
import { isPlainObject } from './util.js';

/**
 * Parameters accepted by the legacy 1.x `messages.send` API.
 * @deprecated Use `new SpringEdge({ apiKey }).sms.send(to, message)` or `SmsClient` instead.
 */
export interface LegacySendParams {
  apikey: string;
  sender: string;
  to?: string | string[];
  recipients?: string | string[];
  message: string;
  format?: string;
  baseUrl?: string;
  transport?: Transport;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

/**
 * Callback signature for the legacy 1.x `messages.send` API.
 * @deprecated Use `new SpringEdge({ apiKey }).sms.send(to, message)` or `SmsClient` instead.
 */
export type LegacySendCallback = (err: SpringEdgeError | null, reply?: Record<string, unknown>) => void;

function sendLegacy(params: LegacySendParams, callback: LegacySendCallback): void;
function sendLegacy(params: LegacySendParams, timeout?: number): Promise<Record<string, unknown>>;
function sendLegacy(params: LegacySendParams, timeout: number | undefined, callback: LegacySendCallback): void;
function sendLegacy(
  params: LegacySendParams,
  timeoutOrCallback?: number | LegacySendCallback,
  maybeCallback?: LegacySendCallback,
): Promise<Record<string, unknown>> | void {
  let timeoutMs: unknown;
  let cb: LegacySendCallback | undefined;
  if (typeof timeoutOrCallback === 'function') {
    cb = timeoutOrCallback;
    timeoutMs = 30000;
  } else {
    timeoutMs = timeoutOrCallback;
    cb = maybeCallback;
  }

  const run = async (): Promise<Record<string, unknown>> => {
    if (!isPlainObject(params)) {
      throw new ValidationError('Parameters are missing');
    }
    if (timeoutMs !== undefined && timeoutMs !== null) {
      if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new ValidationError('timeoutMs must be positive');
      }
    }
    const client = new SmsClient({
      apiKey: params.apikey,
      sender: params.sender,
      timeoutMs: (timeoutMs as number | undefined | null) ?? 30000,
      baseUrl: params.baseUrl,
      transport: params.transport,
      sleep: params.sleep,
      maxRetries: params.maxRetries,
    });
    const to = params.to !== undefined && params.to !== null ? params.to : params.recipients;
    return sendSmsRaw(client, to as string | string[], params.message);
  };

  if (typeof cb === 'function') {
    const callback = cb;
    run().then(
      (reply) => callback(null, reply),
      (err) => callback(err instanceof SpringEdgeError ? err : new SpringEdgeError(err instanceof Error ? err.message : String(err), 'unknown')),
    );
    return;
  }
  return run();
}

/**
 * Backward-compatible 1.x SMS API (`springedge.messages.send(params, timeout?, callback?)`).
 * @deprecated Move to `new SpringEdge({ apiKey }).sms.send(to, message)` or `new SmsClient({ apiKey }).send(to, message)`.
 */
export const messages: {
  /**
   * Sends an SMS using the legacy 1.x parameter shape.
   * @deprecated Move to `new SpringEdge({ apiKey }).sms.send(to, message)` or `SmsClient`.
   */
  send(params: LegacySendParams, callback: LegacySendCallback): void;
  /**
   * Sends an SMS using the legacy 1.x parameter shape and returns a Promise of the raw JSON reply.
   * @deprecated Move to `new SpringEdge({ apiKey }).sms.send(to, message)` or `SmsClient`.
   */
  send(params: LegacySendParams, timeout?: number): Promise<Record<string, unknown>>;
  /**
   * Sends an SMS using the legacy 1.x parameter shape with an explicit timeout and callback.
   * @deprecated Move to `new SpringEdge({ apiKey }).sms.send(to, message)` or `SmsClient`.
   */
  send(params: LegacySendParams, timeout: number | undefined, callback: LegacySendCallback): void;
} = {
  send: sendLegacy,
};
