import { SmsErrorReason, ValidationError } from '../errors.js';
import { normalizeIndianMobile } from '../phone.js';
import { charLength, isBlank, str } from '../util.js';

const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = '\f^{}\\[~]|€';
const GSM_BASIC_SET = new Set<string>(GSM_BASIC);
const GSM_EXT_SET = new Set<string>(GSM_EXT);

const PLACEHOLDER = '{#var#}';
const MAX_TEMPLATE_VAR_CHARS = 30;
const LINE_BREAK_RE = /[\r\n\u0085\u2028\u2029]/;

const ACCOUNT_ERRORS = [
  'invalid api key',
  'invalid credentials or inactive account',
  'insufficent funds',
  'insufficient funds',
  'insufficient credits',
  'invalid sender id',
];

/** Character encoding and SMS segment count calculated by {@link countParts}. */
export interface SmsParts {
  unicode: boolean;
  characters: number;
  parts: number;
}

/** Returns true if the message contains any character outside the GSM 03.38 basic and extension sets. */
export function needsUnicode(text: string): boolean {
  if (typeof text !== 'string') {
    throw new ValidationError('Message must be text');
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (!GSM_BASIC_SET.has(c) && !GSM_EXT_SET.has(c)) {
      return true;
    }
  }
  return false;
}

/** Counts characters (GSM septets or UTF-16 code units) and SMS parts for the given text. */
export function countParts(text: string): SmsParts {
  if (typeof text !== 'string') {
    throw new ValidationError('Message must be text');
  }
  let septets = 0;
  let unicode = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (GSM_EXT_SET.has(c)) {
      septets += 2;
    } else if (GSM_BASIC_SET.has(c)) {
      septets += 1;
    } else {
      unicode = true;
      break;
    }
  }
  if (unicode) {
    const characters = text.length;
    const parts = characters === 0 ? 0 : characters <= 70 ? 1 : Math.ceil(characters / 67);
    return { unicode: true, characters, parts };
  }
  const parts = septets === 0 ? 0 : septets <= 160 ? 1 : Math.ceil(septets / 153);
  return { unicode: false, characters: septets, parts };
}

/** Counts the number of `{#var#}` placeholders in an SMS template. */
export function countTemplateVariables(template: string): number {
  let count = 0;
  let idx = 0;
  while ((idx = template.indexOf(PLACEHOLDER, idx)) !== -1) {
    count++;
    idx += PLACEHOLDER.length;
  }
  return count;
}

/** Replaces each `{#var#}` placeholder in order, enforcing the DLT 30-character variable limit. */
export function fillTemplate(template: string, values: unknown[] = []): string {
  if (typeof template !== 'string') {
    throw new ValidationError('Template text is missing');
  }
  if (!Array.isArray(values)) {
    throw new ValidationError('Template values are missing');
  }
  const count = countTemplateVariables(template);
  const problems: string[] = [];
  if (values.length !== count) {
    problems.push(`expected ${count} value(s), got ${values.length}`);
  }
  const cleaned: string[] = [];
  for (let i = 0; i < values.length; i++) {
    const s = str(values[i]);
    const pos = i + 1;
    if (s === null) {
      problems.push(`value ${pos} must be text or a number`);
    } else if (isBlank(s)) {
      problems.push(`value ${pos} is empty`);
    } else if (LINE_BREAK_RE.test(s)) {
      problems.push(`value ${pos} contains a line break`);
    } else if (charLength(s) > MAX_TEMPLATE_VAR_CHARS) {
      problems.push(`value ${pos} is longer than ${MAX_TEMPLATE_VAR_CHARS} characters`);
    } else {
      cleaned.push(s);
    }
  }
  if (problems.length > 0) {
    throw new ValidationError(`Invalid template values: ${problems.join('; ')}`);
  }
  if (count === 0) {
    return template;
  }
  let out = '';
  let pos = 0;
  for (let i = 0; i < count; i++) {
    const next = template.indexOf(PLACEHOLDER, pos);
    out += template.slice(pos, next);
    out += cleaned[i];
    pos = next + PLACEHOLDER.length;
  }
  out += template.slice(pos);
  return out;
}

/**
 * Splits a string on commas, semicolons and line breaks (or takes a list of strings),
 * cleans Indian mobile numbers with `normalizeIndianMobile`, and removes duplicates while keeping order.
 */
export function smsRecipients(to: string | string[]): string[] {
  let items: unknown[];
  if (typeof to === 'string') {
    items = to.split(/[,;\r\n]+/);
  } else if (Array.isArray(to)) {
    items = to;
  } else {
    throw new ValidationError('Phone number is missing');
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (typeof item === 'string' && isBlank(item)) {
      continue;
    }
    seen.add(normalizeIndianMobile(item));
  }
  if (seen.size === 0) {
    throw new ValidationError('At least one recipient phone number is required');
  }
  return Array.from(seen);
}

function matchesPrefix(normalized: string, prefix: string): boolean {
  if (normalized === prefix) return true;
  if (normalized.length > prefix.length && normalized.startsWith(prefix)) {
    const next = normalized[prefix.length];
    return next === ' ' || next === ':';
  }
  return false;
}

/** Classifies a SpringEdge SMS API error message into `account`, `promo_hours`, or `message`. */
export function smsErrorReason(text: string): SmsErrorReason {
  if (typeof text !== 'string') {
    return 'message';
  }
  const norm = text.replace(/\s+/g, ' ').trim().replace(/\.+$/, '').toLowerCase();
  for (const prefix of ACCOUNT_ERRORS) {
    if (matchesPrefix(norm, prefix)) {
      return 'account';
    }
  }
  if (matchesPrefix(norm, 'promo time exceeded')) {
    return 'promo_hours';
  }
  return 'message';
}
