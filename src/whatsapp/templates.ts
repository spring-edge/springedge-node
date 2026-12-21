import { ValidationError } from '../errors.js';
import { cleanParam, isPlainObject, str } from '../util.js';

export interface TemplateRequirements {
  name: string;
  language: string;
  category: string | null;
  header: { format: string; variables: string[] } | null;
  body: { variables: string[]; named: boolean };
  buttons: Array<{ index: number; type: string; needsValue: boolean }>;
}

export interface TemplateValues {
  /** Positional: ["Asha", "#1042"] or {"1": "Asha", "2": "#1042"}. Named: {first_name: "Asha"}. */
  body?: unknown[] | Record<string, unknown>;
  /** Text header: {text}. Media header: {link} or {id}, plus filename for a document. */
  header?: Record<string, unknown>;
  /** Button values by the button's place in the template, from 0: {"0": "offers/festive", "1": "SAVE20"}. */
  buttons?: unknown[] | Record<string, unknown>;
}

const VAR_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function variablesIn(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  const seen: string[] = [];
  for (const m of text.matchAll(VAR_RE)) if (!seen.includes(m[1])) seen.push(m[1]);
  if (seen.length > 0 && seen.every((v) => /^\d+$/.test(v))) seen.sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  return seen;
}

function components(template: unknown): Array<Record<string, unknown>> {
  if (!isPlainObject(template) || !Array.isArray(template.components)) return [];
  return template.components.filter(isPlainObject);
}

/** What a template needs before it can be sent: header value, body variables, button values. */
export function templateRequirements(template: unknown): TemplateRequirements {
  if (!isPlainObject(template) || typeof template.name !== 'string' || template.name.trim() === '') {
    throw new ValidationError('Template must have a name');
  }
  const req: TemplateRequirements = {
    name: template.name,
    language: str(template.language) ?? '',
    category: typeof template.category === 'string' ? template.category.toUpperCase() : null,
    header: null,
    body: { variables: [], named: false },
    buttons: [],
  };
  for (const c of components(template)) {
    const type = String(c.type ?? '').toUpperCase();
    if (type === 'HEADER') {
      const format = String(c.format ?? 'TEXT').toUpperCase();
      req.header = { format, variables: format === 'TEXT' ? variablesIn(c.text) : [] };
    } else if (type === 'BODY') {
      const vars = variablesIn(c.text);
      req.body = { variables: vars, named: vars.length > 0 && !/^\d+$/.test(vars[0]) };
    } else if (type === 'BUTTONS' && Array.isArray(c.buttons)) {
      c.buttons.forEach((b, index) => {
        const bt = isPlainObject(b) ? String(b.type ?? '').toUpperCase() : '';
        let needsValue = false;
        if (bt === 'URL') needsValue = variablesIn((b as Record<string, unknown>).url).length > 0;
        else if (bt === 'COPY_CODE' || bt === 'OTP') needsValue = true;
        req.buttons.push({ index, type: bt, needsValue });
      });
    }
  }
  return req;
}

function buttonMap(v: unknown, problems: string[]): Map<number, unknown> {
  const out = new Map<number, unknown>();
  if (v === undefined || v === null) return out;
  if (Array.isArray(v)) {
    v.forEach((x, i) => {
      if (x !== undefined && x !== null) out.set(i, x);
    });
  } else if (isPlainObject(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (!/^\d+$/.test(k)) problems.push(`button key "${k}" must be the button's place, from 0`);
      else out.set(parseInt(k, 10), x);
    }
  } else problems.push('buttons must be a list or a map by place');
  return out;
}

/**
 * Builds the "components" array for a template from plain values, and checks that every value the
 * template needs is there (and nothing extra), so the send cannot fail with 131008, 132000 or 132012.
 */
export function buildTemplateComponents(template: unknown, values: TemplateValues | null | undefined): Array<Record<string, unknown>> {
  const req = templateRequirements(template);
  const vals: Record<string, unknown> = isPlainObject(values) ? values : {};
  const problems: string[] = [];
  const out: Array<Record<string, unknown>> = [];

  // Header
  const hv = vals.header;
  if (req.header === null) {
    if (hv !== undefined && hv !== null) problems.push('this template has no header');
  } else if (req.header.format === 'TEXT') {
    if (req.header.variables.length === 0) {
      if (hv !== undefined && hv !== null) problems.push('this template\'s header has no variable');
    } else if (!isPlainObject(hv) || hv.link !== undefined || hv.id !== undefined) {
      problems.push('header needs {text}');
    } else {
      const t = cleanParam(hv.text);
      if (t === null) problems.push('header text is missing');
      else out.push({ type: 'header', parameters: [{ type: 'text', text: t }] });
    }
  } else if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(req.header.format)) {
    const kind = req.header.format.toLowerCase();
    if (!isPlainObject(hv)) {
      problems.push(`header needs a ${kind}: {link} or {id}`);
    } else {
      const hasLink = hv.link !== undefined && hv.link !== null;
      const hasId = hv.id !== undefined && hv.id !== null;
      const media: Record<string, unknown> = {};
      if (hasLink === hasId) problems.push(`header needs exactly one of link or id`);
      else if (hasLink) {
        if (typeof hv.link !== 'string' || !/^https:\/\/\S+$/i.test(hv.link)) problems.push('header link must be a public https:// address');
        else media.link = hv.link;
      } else {
        const id = str(hv.id);
        if (id === null || id.trim() === '') problems.push('header id is empty');
        else media.id = id;
      }
      if (hv.text !== undefined) problems.push(`header is a ${kind}, not text`);
      if (hv.filename !== undefined && hv.filename !== null) {
        if (kind !== 'document') problems.push('filename is only for a document header');
        else if (typeof hv.filename !== 'string' || hv.filename.trim() === '') problems.push('filename is empty');
        else media.filename = hv.filename;
      }
      out.push({ type: 'header', parameters: [{ type: kind, [kind]: media }] });
    }
  } else if (req.header.format === 'LOCATION') {
    const loc = isPlainObject(hv) ? hv.location : undefined;
    if (!isPlainObject(loc) || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') {
      problems.push('header needs {location: {latitude, longitude}}');
    } else out.push({ type: 'header', parameters: [{ type: 'location', location: loc }] });
  } else {
    problems.push(`header format ${req.header.format} is not supported`);
  }

  // Body
  const bv = vals.body;
  const vars = req.body.variables;
  let firstBodyValue: string | null = null;
  if (vars.length === 0) {
    const has = Array.isArray(bv) ? bv.length > 0 : isPlainObject(bv) ? Object.keys(bv).length > 0 : bv !== undefined && bv !== null;
    if (has) problems.push('this template\'s body has no variables');
  } else {
    const params: Array<Record<string, unknown>> = [];
    let ordered: unknown[] | null = null;
    if (req.body.named) {
      if (!isPlainObject(bv)) problems.push(`body needs named values: ${vars.join(', ')}`);
      else {
        for (const k of Object.keys(bv)) if (!vars.includes(k)) problems.push(`body has no variable "${k}"`);
        ordered = vars.map((k) => bv[k]);
      }
    } else if (Array.isArray(bv)) {
      if (bv.length !== vars.length) problems.push(`body needs ${vars.length} values, got ${bv.length}`);
      else ordered = bv;
    } else if (isPlainObject(bv)) {
      const keys = Object.keys(bv);
      if (keys.length !== vars.length || !vars.every((k) => keys.includes(k))) {
        problems.push(`body needs values for ${vars.map((v) => '{{' + v + '}}').join(', ')}`);
      } else ordered = vars.map((k) => bv[k]);
    } else {
      problems.push(`body needs ${vars.length} values`);
    }
    if (ordered !== null) {
      ordered.forEach((v, i) => {
        const t = cleanParam(v);
        if (t === null) problems.push(`body value {{${vars[i]}}} is missing or empty`);
        else {
          if (i === 0) firstBodyValue = t;
          const p: Record<string, unknown> = { type: 'text', text: t };
          if (req.body.named) p.parameter_name = vars[i];
          params.push(p);
        }
      });
      if (params.length === vars.length) out.push({ type: 'body', parameters: params });
    }
  }

  // Buttons
  const given = buttonMap(vals.buttons, problems);
  for (const idx of given.keys()) {
    const b = req.buttons.find((x) => x.index === idx);
    if (!b || !b.needsValue) problems.push(`button ${idx} takes no value`);
  }
  for (const b of req.buttons) {
    if (!b.needsValue) continue;
    let raw = given.get(b.index);
    if ((raw === undefined || raw === null) && req.category === 'AUTHENTICATION' && vars.length === 1) raw = firstBodyValue;
    const t = cleanParam(raw);
    if (t === null) {
      problems.push(`button ${b.index} needs a value`);
      continue;
    }
    if (b.type === 'COPY_CODE') {
      out.push({ type: 'button', sub_type: 'copy_code', index: String(b.index), parameters: [{ type: 'coupon_code', coupon_code: t }] });
    } else {
      out.push({ type: 'button', sub_type: 'url', index: String(b.index), parameters: [{ type: 'text', text: t }] });
    }
  }

  if (problems.length > 0) throw new ValidationError(`Template "${req.name}": ${problems.join('; ')}`);
  return out;
}
