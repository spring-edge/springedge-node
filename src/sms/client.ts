import { SpringEdgeError, ValidationError } from '../errors.js';
import { defaultSleep, fetchTransport, Transport, TransportResponse } from '../transport.js';
import { charLength, fromUtf8, isBlank, isPlainObject, str, toInt, utf8 } from '../util.js';
import { countTemplateVariables, needsUnicode, smsErrorReason, smsRecipients } from './text.js';

/** Default base URL for SpringEdge's SMS API. */
export const DEFAULT_SMS_BASE_URL = 'https://web.springedge.com/api';

const MAX_GSM_CHARS = 2800;
const MAX_UNICODE_CHARS = 1400;
const URL_RE = /^https?:\/\/\S+$/i;
const LABEL_RE = /^[A-Za-z0-9_-]{1,100}$/;
const DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

/** Configuration for {@link SmsClient}. */
export interface SmsConfig {
  apiKey: string;
  sender?: string | null;
  baseUrl?: string;
  timeoutMs?: number;
  /** Automatic retries after HTTP 429 only (default 2). Nothing else is ever retried automatically. */
  maxRetries?: number;
  transport?: Transport;
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
}

/** Per-message options when sending an SMS via {@link SmsClient.send}. */
export interface SmsSendOptions {
  /** Overrides the default sender ID configured on the client. */
  sender?: string;
  /** Controls Unicode encoding (null/omitted = automatic detection, true = force, false = disallow). */
  unicode?: boolean | null;
  /** Callback URL for GET delivery reports (requires {@link label}). */
  callbackUrl?: string;
  /** Alphanumeric/underscore/hyphen tracking label (1 to 100 characters). */
  label?: string;
}

/** Result of sending an SMS through SpringEdge. */
export interface SmsSendResult {
  groupId: string | null;
  messageIds: string[];
  status: string | null;
  recipients: string[];
}

/** Delivery status of a single SMS message. */
export interface SmsStatus {
  messageId: string | null;
  recipient: string | null;
  status: string | null;
  updatedAt: string | null;
}

/** Approved DLT sender ID (header) on the SpringEdge account. */
export interface SmsSender {
  name: string | null;
  type: string | null;
  templateCount: number | null;
}

/** Approved DLT SMS template for a sender ID. */
export interface SmsTemplate {
  text: string;
  variables: number;
}

const rawSenders = new WeakMap<
  SmsClient,
  (to: string | string[], message: string, options?: SmsSendOptions) => Promise<Record<string, unknown>>
>();

/** @internal Sends an SMS through an SmsClient and returns the raw JSON object from SpringEdge. */
export function sendSmsRaw(
  client: SmsClient,
  to: string | string[],
  message: string,
  options?: SmsSendOptions,
): Promise<Record<string, unknown>> {
  const fn = rawSenders.get(client);
  if (!fn) {
    throw new ValidationError('Invalid SmsClient instance');
  }
  return fn(to, message, options);
}

function nonBlankStr(v: unknown): string | null {
  const s = str(v);
  if (s === null || isBlank(s)) return null;
  return s.trim();
}

function retryAfterSeconds(headers: Record<string, string>): number | null {
  let v = headers['retry-after'];
  if (v === undefined) {
    for (const [k, val] of Object.entries(headers)) {
      if (k.toLowerCase() === 'retry-after') {
        v = val;
        break;
      }
    }
  }
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return parseInt(v.trim(), 10);
  return null;
}

function parseMessageIds(raw: unknown): string[] {
  const out: string[] = [];
  if (typeof raw === 'string') {
    for (const part of raw.split(',')) {
      const t = part.trim();
      if (t !== '') out.push(t);
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      const s = nonBlankStr(item);
      if (s !== null) out.push(s);
    }
  }
  return out;
}

function parseStatusRow(row: Record<string, unknown>, fallbackMessageId: string | null): SmsStatus {
  return {
    messageId: nonBlankStr(row.id) ?? fallbackMessageId,
    recipient: nonBlankStr(row.Recipient),
    status: nonBlankStr(row.status),
    updatedAt: nonBlankStr(row.UpdatedTime),
  };
}

/** Client for sending Indian DLT SMS and querying balances, senders, templates and delivery status via SpringEdge. */
export class SmsClient {
  /** Default sender ID configured on this client, or null. */
  readonly sender: string | null;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly transport: Transport;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly userAgent: string | null;

  constructor(config: SmsConfig) {
    if (!isPlainObject(config) || typeof config.apiKey !== 'string' || isBlank(config.apiKey)) {
      throw new ValidationError('API key is missing');
    }
    this.apiKey = config.apiKey.trim();

    if (config.sender !== undefined && config.sender !== null && typeof config.sender !== 'string') {
      throw new ValidationError('Sender ID must be text');
    }
    this.sender = typeof config.sender === 'string' && !isBlank(config.sender) ? config.sender.trim() : null;

    if (config.baseUrl !== undefined && config.baseUrl !== null && typeof config.baseUrl !== 'string') {
      throw new ValidationError('Base URL must start with http:// or https://');
    }
    const rawUrl = (config.baseUrl ?? DEFAULT_SMS_BASE_URL).replace(/\/+$/, '');
    if (rawUrl.includes('\n') || !URL_RE.test(rawUrl)) {
      throw new ValidationError('Base URL must start with http:// or https://');
    }
    this.baseUrl = rawUrl;

    const timeoutMs = config.timeoutMs ?? 30000;
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new ValidationError('timeoutMs must be positive');
    }
    this.timeoutMs = timeoutMs;

    const maxRetries = config.maxRetries ?? 2;
    this.maxRetries = typeof maxRetries === 'number' && Number.isFinite(maxRetries) ? Math.max(0, Math.floor(maxRetries)) : 2;
    this.transport = config.transport ?? fetchTransport;
    this.sleep = config.sleep ?? defaultSleep;
    this.userAgent = typeof config.userAgent === 'string' && !isBlank(config.userAgent) ? config.userAgent.trim() : null;

    rawSenders.set(this, async (to, message, options) => (await this.sendInternal(to, message, options)).raw);
  }

  /** Sends an SMS to one or more Indian mobile numbers. */
  async send(to: string | string[], message: string, options?: SmsSendOptions): Promise<SmsSendResult> {
    return (await this.sendInternal(to, message, options)).result;
  }

  /** Checks delivery status for a single SMS message ID. */
  async getStatus(messageId: string): Promise<SmsStatus> {
    if (typeof messageId !== 'string' || isBlank(messageId)) {
      throw new ValidationError('Message ID is missing');
    }
    const cleanId = messageId.trim();
    const { res, json } = await this.postAndParse('status/message', { messageid: cleanId }, false);
    if (!isPlainObject(json)) {
      throw this.unexpectedReply(false, res);
    }
    return parseStatusRow(json, cleanId);
  }

  /** Checks delivery status for all messages in a batch group ID. */
  async getGroupStatus(groupId: string | number): Promise<SmsStatus[]> {
    let cleanId: string;
    if (typeof groupId === 'number') {
      if (!Number.isInteger(groupId)) {
        throw new ValidationError('Group ID must be a whole number');
      }
      cleanId = String(groupId);
    } else if (typeof groupId === 'string') {
      if (isBlank(groupId)) {
        throw new ValidationError('Group ID is missing');
      }
      cleanId = groupId.trim();
    } else {
      throw new ValidationError('Group ID is missing');
    }

    const { res, json } = await this.postAndParse('status/group', { messagegid: cleanId }, false);
    if (Array.isArray(json)) {
      return json.map((item) => {
        if (!isPlainObject(item)) throw this.unexpectedReply(false, res);
        return parseStatusRow(item, null);
      });
    }
    if (isPlainObject(json) && nonBlankStr(json.id) !== null) {
      return [parseStatusRow(json, null)];
    }
    throw this.unexpectedReply(false, res);
  }

  /** Returns the remaining SMS credit balance on the SpringEdge account. */
  async getBalance(): Promise<number> {
    const { res, json } = await this.postAndParse('status/credit', {}, false);
    if (!isPlainObject(json)) {
      throw this.unexpectedReply(false, res);
    }
    const raw = json.credits;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw;
    }
    if (typeof raw === 'string') {
      const t = raw.trim();
      if (!t.includes('\n') && DECIMAL_RE.test(t)) {
        const d = Number(t);
        if (Number.isFinite(d)) return d;
      }
    }
    throw this.unexpectedReply(false, res);
  }

  /** Lists approved DLT sender IDs (headers) on the SpringEdge account. */
  async listSenders(): Promise<SmsSender[]> {
    const { res, json } = await this.postAndParse('web/get_headers', {}, false);
    if (!isPlainObject(json) || !Array.isArray(json.headers)) {
      throw this.unexpectedReply(false, res);
    }
    return json.headers.map((item) => {
      if (!isPlainObject(item)) throw this.unexpectedReply(false, res);
      return {
        name: str(item.header_name),
        type: str(item.type),
        templateCount: toInt(item.templates),
      };
    });
  }

  /** Lists approved DLT templates for the given sender ID (or the default sender configured on this client). */
  async listTemplates(sender?: string): Promise<SmsTemplate[]> {
    const hasSender = sender !== undefined && sender !== null;
    if (hasSender && typeof sender !== 'string') {
      throw new ValidationError('Sender ID must be text');
    }
    const rawSender = hasSender ? (sender as string) : this.sender;
    if (rawSender === null || isBlank(rawSender)) {
      throw new ValidationError('Sender ID is missing');
    }
    const { res, json } = await this.postAndParse('web/get_templates', { sender: rawSender.trim() }, false);
    if (!isPlainObject(json) || !Array.isArray(json.templates)) {
      throw this.unexpectedReply(false, res);
    }
    return json.templates.map((item) => {
      if (!isPlainObject(item)) throw this.unexpectedReply(false, res);
      const text = str(item.template_text);
      if (text === null) throw this.unexpectedReply(false, res);
      return { text, variables: countTemplateVariables(text) };
    });
  }

  private async sendInternal(
    to: string | string[],
    message: string,
    options?: SmsSendOptions,
  ): Promise<{ result: SmsSendResult; raw: Record<string, unknown> }> {
    const recipients = smsRecipients(to);
    if (options !== undefined && options !== null && !isPlainObject(options)) {
      throw new ValidationError('Options must be an object');
    }
    const opts = isPlainObject(options) ? options : {};

    const hasOptSender = opts.sender !== undefined && opts.sender !== null;
    if (hasOptSender && typeof opts.sender !== 'string') {
      throw new ValidationError('Sender ID must be text');
    }
    const rawSender = hasOptSender ? (opts.sender as string) : this.sender;
    if (rawSender === null || isBlank(rawSender)) {
      throw new ValidationError('Sender ID is missing');
    }
    const sender = rawSender.trim();

    if (typeof message !== 'string') {
      throw new ValidationError('Message must be text');
    }
    if (isBlank(message)) {
      throw new ValidationError('Message is empty');
    }

    const needUni = needsUnicode(message);
    if (opts.unicode !== undefined && opts.unicode !== null && typeof opts.unicode !== 'boolean') {
      throw new ValidationError('unicode must be true, false, or null');
    }
    const unicodeOpt = opts.unicode ?? null;
    if (unicodeOpt === false && needUni) {
      throw new ValidationError('Message contains non-GSM characters and requires Unicode');
    }
    const useUnicode = unicodeOpt !== null ? unicodeOpt : needUni;
    const maxLen = useUnicode ? MAX_UNICODE_CHARS : MAX_GSM_CHARS;
    if (charLength(message) > maxLen) {
      throw new ValidationError(`Message is longer than ${maxLen} characters`);
    }

    const callbackUrl = opts.callbackUrl ?? null;
    const label = opts.label ?? null;
    if (callbackUrl !== null) {
      if (typeof callbackUrl !== 'string' || callbackUrl.includes('\n') || !URL_RE.test(callbackUrl)) {
        throw new ValidationError('Callback URL must start with http:// or https://');
      }
    }
    if (label !== null) {
      if (typeof label !== 'string' || label.includes('\n') || !LABEL_RE.test(label)) {
        throw new ValidationError('Label must be 1 to 100 letters, digits, underscores, or hyphens');
      }
    }
    if (callbackUrl !== null && label === null) {
      throw new ValidationError('A label is required when callbackUrl is given');
    }

    const fields: Record<string, string> = {
      sender,
      to: recipients.join(','),
      message,
    };
    if (useUnicode) fields.unicode = '1';
    if (callbackUrl !== null) fields.callbackurl = callbackUrl;
    if (label !== null) fields.label = label;

    const { res, json } = await this.postAndParse('web/send', fields, true);
    if (!isPlainObject(json)) {
      throw this.unexpectedReply(true, res);
    }
    const groupId = nonBlankStr(json.groupID);
    const messageIds = parseMessageIds(json.MessageIDs);
    if (groupId === null && messageIds.length === 0) {
      throw this.unexpectedReply(true, res);
    }
    const status = nonBlankStr(json.status);
    return {
      result: { groupId, messageIds, status, recipients },
      raw: json,
    };
  }

  private async postAndParse(
    endpoint: string,
    fields: Record<string, string>,
    isSend: boolean,
  ): Promise<{ res: TransportResponse; json: unknown }> {
    const form = new URLSearchParams();
    form.append('apikey', this.apiKey);
    for (const [k, v] of Object.entries(fields)) {
      form.append(k, v);
    }
    form.append('format', 'json');

    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
      accept: 'application/json',
    };
    if (this.userAgent !== null) {
      headers['user-agent'] = this.userAgent;
    }

    const url = `${this.baseUrl}/${endpoint}`;
    const body = utf8(form.toString());

    let res: TransportResponse;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await this.transport({ method: 'POST', url, headers: { ...headers }, body, timeoutMs: this.timeoutMs });
      } catch (e) {
        const rawMsg = e instanceof Error ? e.message : String(e);
        const redacted = this.redact(rawMsg);
        const reason = isBlank(redacted) ? 'network error' : redacted;
        const msg = isSend
          ? `No answer from SpringEdge (${reason}): the SMS may or may not have been sent`
          : `No answer from SpringEdge (${reason})`;
        throw new SpringEdgeError(msg, 'unknown', { details: reason });
      }
      if (res.status === 429 && attempt < this.maxRetries) {
        const wait = Math.min(60, Math.max(1, retryAfterSeconds(res.headers) ?? 1));
        await this.sleep(wait * 1000);
        continue;
      }
      break;
    }

    const json = this.parseCheckedReply(res, isSend);
    return { res, json };
  }

  private parseCheckedReply(res: TransportResponse, isSend: boolean): unknown {
    const status = res.status;
    const bodyText = fromUtf8(res.body);

    if (status === 429) {
      throw new SpringEdgeError('Too many requests (HTTP 429): try again later', 'retry', {
        httpStatus: status,
        details: this.clipDetails(bodyText),
        retryAfter: retryAfterSeconds(res.headers),
      });
    }
    if (status >= 500) {
      const msg = isSend
        ? `SpringEdge server error (HTTP ${status}): the SMS may or may not have been sent`
        : `SpringEdge server error (HTTP ${status})`;
      throw new SpringEdgeError(msg, 'unknown', {
        httpStatus: status,
        details: this.clipDetails(bodyText),
      });
    }

    let json: unknown;
    let validJson = true;
    try {
      json = JSON.parse(bodyText);
    } catch {
      validJson = false;
    }

    const is2xx = status >= 200 && status < 300;
    let rawError: string | null = null;
    if (validJson && isPlainObject(json)) {
      const errVal = json.error;
      if (typeof errVal === 'string' && !isBlank(errVal)) {
        rawError = errVal;
      }
    } else if (validJson && typeof json === 'string' && !isBlank(json)) {
      rawError = json;
    } else if (!validJson && !is2xx && !isBlank(bodyText)) {
      rawError = bodyText;
    }

    if (rawError !== null) {
      const cleaned = this.cleanErrorText(rawError);
      const smsReason = smsErrorReason(cleaned);
      throw new SpringEdgeError(cleaned, 'refused', {
        httpStatus: status,
        details: cleaned,
        smsReason,
      });
    }

    if (!is2xx) {
      const msg = `HTTP ${status}`;
      throw new SpringEdgeError(msg, 'refused', {
        httpStatus: status,
        details: msg,
      });
    }

    return validJson ? json : undefined;
  }

  private unexpectedReply(isSend: boolean, res: TransportResponse): SpringEdgeError {
    const msg = isSend
      ? 'Unexpected reply from SpringEdge: the SMS may or may not have been sent'
      : 'Unexpected reply from SpringEdge';
    return new SpringEdgeError(msg, 'unknown', {
      httpStatus: res.status,
      details: this.clipDetails(fromUtf8(res.body)),
    });
  }

  private cleanErrorText(raw: string): string {
    const s = this.redact(raw).replace(/\s+/g, ' ').trim();
    return s.length <= 500 ? s : s.slice(0, 500);
  }

  private clipDetails(raw: string): string | null {
    const s = this.redact(raw).trim();
    return s === '' ? null : s.slice(0, 500);
  }

  private redact(text: string): string {
    let result = text.split(this.apiKey).join('***');
    const formEncoded = new URLSearchParams({ k: this.apiKey }).toString().slice(2);
    if (formEncoded !== this.apiKey) {
      result = result.split(formEncoded).join('***');
    }
    const pctEncoded = encodeURIComponent(this.apiKey);
    if (pctEncoded !== this.apiKey && pctEncoded !== formEncoded) {
      result = result.split(pctEncoded).join('***');
    }
    return result;
  }
}
