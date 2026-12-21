import { ValidationError } from './errors.js';
import { SmsClient } from './sms/client.js';
import { Transport } from './transport.js';
import { isPlainObject } from './util.js';
import { ClientConfig, WhatsAppClient } from './whatsapp/client.js';

/** Configuration for the combined {@link SpringEdge} SDK client. */
export interface SpringEdgeConfig {
  apiKey: string;
  /** Default SMS sender ID (header). */
  sender?: string | null;
  /** Default WhatsApp Business Phone Number ID. */
  phoneNumberId?: string | null;
  /** Default WhatsApp Business Account ID (WABA ID). */
  wabaId?: string | null;
  /** Override for the SMS API base URL. */
  smsBaseUrl?: string;
  /** Override for the WhatsApp API base URL. */
  whatsappBaseUrl?: string;
  timeoutMs?: number;
  /** Automatic retries after HTTP 429 only (default 2). */
  maxRetries?: number;
  transport?: Transport;
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
}

/** Combined SpringEdge SDK entry point exposing both SMS and WhatsApp clients. */
export class SpringEdge {
  /** Client for SpringEdge SMS operations. */
  readonly sms: SmsClient;
  /** Client for SpringEdge WhatsApp Business operations. */
  readonly whatsapp: WhatsAppClient;
  private readonly baseWhatsAppConfig: Omit<ClientConfig, 'phoneNumberId' | 'wabaId'>;

  constructor(config: SpringEdgeConfig) {
    if (!isPlainObject(config)) {
      throw new ValidationError('Config is missing');
    }
    this.sms = new SmsClient({
      apiKey: config.apiKey,
      sender: config.sender,
      baseUrl: config.smsBaseUrl,
      timeoutMs: config.timeoutMs,
      maxRetries: config.maxRetries,
      transport: config.transport,
      sleep: config.sleep,
      userAgent: config.userAgent,
    });
    this.baseWhatsAppConfig = {
      apiKey: config.apiKey,
      baseUrl: config.whatsappBaseUrl,
      timeoutMs: config.timeoutMs,
      maxRetries: config.maxRetries,
      transport: config.transport,
      sleep: config.sleep,
      userAgent: config.userAgent,
    };
    this.whatsapp = new WhatsAppClient({
      ...this.baseWhatsAppConfig,
      phoneNumberId: config.phoneNumberId,
      wabaId: config.wabaId,
    });
  }

  /** Creates a WhatsApp client with the same key and HTTP settings for another phone number or WABA. */
  whatsappFor(phoneNumberId?: string | null, wabaId?: string | null): WhatsAppClient {
    return new WhatsAppClient({
      ...this.baseWhatsAppConfig,
      phoneNumberId,
      wabaId,
    });
  }
}
