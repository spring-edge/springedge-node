/** Metadata for a known SpringEdge SMS delivery status code. */
export interface SmsStatusInfo {
  readonly final: boolean;
  readonly delivered: boolean;
  readonly description: string;
}

/** Known SpringEdge SMS delivery status codes and their plain-English meanings. */
export const SMS_STATUSES: Readonly<Record<string, SmsStatusInfo>> = {
  DELIVRD: { final: true, delivered: true, description: 'Delivered' },
  'AWAITED-DLR': { final: false, delivered: false, description: 'Sent, waiting for the delivery report' },
  'EXPIRED-DLR': { final: true, delivered: false, description: 'No delivery report received' },
  UNDELIV: { final: true, delivered: false, description: 'Not delivered (phone off or out of reach)' },
  FAILED: { final: true, delivered: false, description: 'Failed' },
  EXPIRED: { final: true, delivered: false, description: 'Expired before delivery' },
  REJECTD: { final: true, delivered: false, description: 'Rejected by the operator (often a template or sender ID mismatch)' },
  DNDNUMB: { final: true, delivered: false, description: 'Blocked: the number is on DND' },
  'INVLD-NUM': { final: true, delivered: false, description: 'Invalid number' },
};

const KNOWN = new Map<string, SmsStatusInfo>(Object.entries(SMS_STATUSES));

function lookup(status: string | null | undefined): SmsStatusInfo | undefined {
  if (typeof status !== 'string') return undefined;
  return KNOWN.get(status.trim().toUpperCase());
}

/** Returns true when the status is a known terminal state (every known code except AWAITED-DLR). */
export function isFinalStatus(status: string | null | undefined): boolean {
  const info = lookup(status);
  return info !== undefined && info.final;
}

/** Returns true when the status indicates successful delivery (DELIVRD). */
export function isDeliveredStatus(status: string | null | undefined): boolean {
  const info = lookup(status);
  return info !== undefined && info.delivered;
}

/** Returns a plain-English description for known status codes, or the input status as given if unknown or null. */
export function describeStatus(status: string | null | undefined): string | null {
  if (status === null || status === undefined) return null;
  if (typeof status !== 'string') return null;
  const info = lookup(status);
  return info !== undefined ? info.description : status;
}
