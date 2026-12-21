/** SDK version string. */
export const VERSION = '2.0.0';

export { SpringEdge } from './springedge.js';
export type { SpringEdgeConfig } from './springedge.js';

export {
  SpringEdgeError,
  ValidationError,
  SpringEdgeWhatsAppError,
} from './errors.js';
export type { ErrorKind, SmsErrorReason, ErrorOptions } from './errors.js';

export { fetchTransport, defaultSleep } from './transport.js';
export type { TransportRequest, TransportResponse, Transport } from './transport.js';

export { normalizePhone, normalizeIndianMobile } from './phone.js';

export { DEFAULT_SMS_BASE_URL, SmsClient } from './sms/client.js';
export type {
  SmsConfig,
  SmsSendOptions,
  SmsSendResult,
  SmsStatus,
  SmsSender,
  SmsTemplate,
} from './sms/client.js';

export {
  needsUnicode,
  countParts,
  fillTemplate,
  smsRecipients,
  smsErrorReason,
} from './sms/text.js';
export type { SmsParts } from './sms/text.js';

export {
  SMS_STATUSES,
  isFinalStatus,
  isDeliveredStatus,
  describeStatus,
} from './sms/status.js';
export type { SmsStatusInfo } from './sms/status.js';

export { parseDeliveryReport } from './sms/delivery.js';
export type { DeliveryReportParams, DeliveryReport } from './sms/delivery.js';

export {
  DEFAULT_BASE_URL,
  DEFAULT_BASE_URL as DEFAULT_WHATSAPP_BASE_URL,
  MAX_UPLOAD_BYTES,
  MEDIA_TYPES,
  UPLOAD_MIME_TYPES,
  WhatsAppClient,
} from './whatsapp/client.js';
export type {
  ClientConfig,
  SendOptions,
  TextOptions,
  InteractiveOptions,
  SendResult,
  MessageStatus,
  MediaInfo,
  ConnectionResult,
  MediaType,
} from './whatsapp/client.js';

export { templateRequirements, buildTemplateComponents } from './whatsapp/templates.js';
export type { TemplateRequirements, TemplateValues } from './whatsapp/templates.js';

export {
  verifySignature,
  normalizeErrors,
  parseWebhook,
  handleWebhook,
  shouldApplyStatus,
  eventKey,
} from './whatsapp/webhook.js';
export type {
  WebhookError,
  StatusEvent,
  MessageEvent,
  WebhookEvent,
} from './whatsapp/webhook.js';

export { idempotencyKey } from './whatsapp/idempotency.js';

export { messages } from './legacy.js';
export type { LegacySendParams, LegacySendCallback } from './legacy.js';
