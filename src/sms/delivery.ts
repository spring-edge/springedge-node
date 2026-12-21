import { ValidationError } from '../errors.js';
import { isBlank, isPlainObject } from '../util.js';

/** Accepted query parameter inputs for parsing a delivery report callback. */
export type DeliveryReportParams = Record<string, string | string[] | undefined> | URLSearchParams;

/** Parsed GET query callback sent by SpringEdge when an SMS delivery status arrives. */
export interface DeliveryReport {
  messageId: string;
  status: string;
  recipient: string | null;
  label: string | null;
}

function firstParam(params: Record<string, unknown> | URLSearchParams, key: string): string | null {
  let raw: unknown;
  if (params instanceof URLSearchParams) {
    raw = params.get(key);
  } else {
    raw = Object.prototype.hasOwnProperty.call(params, key) ? params[key] : undefined;
    if (Array.isArray(raw)) raw = raw.length > 0 ? raw[0] : undefined;
  }
  if (typeof raw !== 'string' || isBlank(raw)) return null;
  return raw.trim();
}

/**
 * Parses GET query parameters sent by SpringEdge to an SMS delivery report callback URL.
 * Supports plain query objects (including array values, using the first value) and URLSearchParams.
 */
export function parseDeliveryReport(params: DeliveryReportParams): DeliveryReport {
  if (!(params instanceof URLSearchParams) && !isPlainObject(params)) {
    throw new ValidationError('Delivery report parameters are missing');
  }
  const messageId = firstParam(params, 'messageid');
  if (messageId === null) {
    throw new ValidationError('Delivery report messageid is missing');
  }
  const status = firstParam(params, 'status');
  if (status === null) {
    throw new ValidationError('Delivery report status is missing');
  }
  const recipient = firstParam(params, 'recipient');
  const label = firstParam(params, 'label');
  return { messageId, status, recipient, label };
}
