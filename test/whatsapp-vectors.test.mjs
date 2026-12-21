// Runs the shared cases in ./spec/whatsapp-vectors.json against the built library (dist/esm and dist/cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHmac, createHash, randomBytes } from 'node:crypto';
import * as esm from '../dist/esm/index.js';

const cjs = createRequire(import.meta.url)('../dist/cjs/index.js');
const V = JSON.parse(readFileSync(new URL('./spec/whatsapp-vectors.json', import.meta.url), 'utf8'));

const b64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const strip = (e) => {
  const { raw, ...rest } = e;
  return rest;
};

function decodeArgs(args) {
  return args.map((a) => (a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a).length === 1 && 'base64' in a ? b64(a.base64) : a));
}

function responseFor(r) {
  if (r.throw) return { throw: r.throw };
  const headers = {};
  for (const [k, v] of Object.entries(r.headers ?? {})) headers[k.toLowerCase()] = v;
  let body;
  if (r.json !== undefined) body = new TextEncoder().encode(JSON.stringify(r.json));
  else if (r.base64 !== undefined) body = b64(r.base64);
  else body = new TextEncoder().encode(r.text ?? '');
  return { status: r.status, headers, body };
}

function parseMultipart(contentType, body) {
  const boundary = contentType.split('boundary=')[1];
  const buf = Buffer.from(body);
  const parts = {};
  const sep = Buffer.from('--' + boundary);
  let pos = buf.indexOf(sep);
  while (pos !== -1) {
    const start = pos + sep.length;
    if (buf.slice(start, start + 2).toString() === '--') break;
    const next = buf.indexOf(sep, start);
    const chunk = buf.slice(start + 2, next - 2);
    const split = chunk.indexOf('\r\n\r\n');
    const head = chunk.slice(0, split).toString();
    const content = chunk.slice(split + 4);
    const name = /name="([^"]*)"/.exec(head)[1];
    const filename = /filename="([^"]*)"/.exec(head)?.[1];
    const ctype = /Content-Type: (.*)/i.exec(head)?.[1]?.trim();
    parts[name] = { content, filename, ctype };
    pos = next;
  }
  return parts;
}

for (const [label, lib] of [['esm', esm], ['cjs', cjs]]) {
  test(`${label}: phone`, () => {
    for (const c of V.phone) {
      if (c.error) assert.throws(() => lib.normalizePhone(c.input), (e) => e.kind === 'invalid', JSON.stringify(c.input));
      else assert.equal(lib.normalizePhone(c.input), c.output, JSON.stringify(c.input));
    }
  });

  test(`${label}: idempotency key`, () => {
    for (const c of V.idempotencyKey) {
      if (c.error) assert.throws(() => lib.idempotencyKey(...c.parts), (e) => e.kind === 'invalid');
      else assert.equal(lib.idempotencyKey(...c.parts), c.output);
    }
  });

  test(`${label}: templates`, () => {
    for (const t of V.templates) {
      assert.deepEqual(lib.templateRequirements(t.template), t.requirements, t.id);
      t.cases.forEach((c, i) => {
        const name = `${t.id} #${i}`;
        if (c.error) assert.throws(() => lib.buildTemplateComponents(t.template, c.values), (e) => e.kind === 'invalid', name);
        else assert.deepEqual(lib.buildTemplateComponents(t.template, c.values), c.components, name);
      });
    }
  });

  for (const r of V.requests) {
    test(`${label}: request ${r.id}`, async () => {
      const sent = [];
      const sleeps = [];
      const queue = r.responses.map(responseFor);
      const client = new lib.WhatsAppClient({
        ...V.config,
        ...(r.config ?? {}),
        transport: async (req) => {
          sent.push(req);
          const next = queue.shift();
          if (!next) throw new Error('unexpected extra request');
          if (next.throw) throw new Error(next.throw);
          return next;
        },
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      let result;
      let error;
      try {
        result = await client[r.call](...decodeArgs(r.args));
      } catch (e) {
        error = e;
      }
      if (r.error) {
        assert.ok(error, 'expected an error');
        assert.ok(error instanceof lib.SpringEdgeError, String(error));
        for (const [k, v] of Object.entries(r.error)) assert.deepEqual(error[k], v, `error.${k}`);
      } else {
        if (error) throw error;
        if (r.resultBase64 !== undefined) assert.deepEqual(Buffer.from(result).toString('base64'), r.resultBase64);
        else assert.deepEqual(result, r.result);
      }
      assert.equal(sent.length, r.expect.length, 'number of requests');
      r.expect.forEach((ex, i) => {
        const req = sent[i];
        assert.equal(req.method, ex.method);
        assert.equal(req.url, ex.url);
        for (const [k, v] of Object.entries(ex.headers ?? {})) assert.equal(req.headers[k], v, `header ${k}`);
        for (const k of ex.headersAbsent ?? []) assert.equal(req.headers[k], undefined, `header ${k} absent`);
        if (ex.json !== undefined) assert.deepEqual(JSON.parse(Buffer.from(req.body).toString('utf8')), ex.json);
        if (ex.method === 'GET') assert.equal(req.body, undefined);
        if (ex.multipart) {
          assert.ok(req.headers['content-type'].startsWith(ex.contentTypePrefix));
          const parts = parseMultipart(req.headers['content-type'], req.body);
          for (const [k, v] of Object.entries(ex.multipart.fields)) assert.equal(parts[k].content.toString(), v);
          const f = parts[ex.multipart.file.name];
          assert.equal(f.filename, ex.multipart.file.filename);
          assert.equal(f.ctype, ex.multipart.file.contentType);
          assert.equal(f.content.toString('base64'), ex.multipart.file.base64);
        }
      });
      assert.deepEqual(sleeps, r.sleeps ?? []);
    });
  }

  test(`${label}: webhook signature`, () => {
    for (const c of V.webhookSignature) {
      assert.equal(lib.verifySignature(c.body, c.header, c.secret), c.valid, JSON.stringify(c.header));
      assert.equal(lib.verifySignature(new TextEncoder().encode(c.body), c.header, c.secret), c.valid);
    }
  });

  test(`${label}: webhook parse`, () => {
    for (const c of V.webhookParse) {
      if (c.error) assert.throws(() => lib.parseWebhook(c.body), (e) => e.kind === 'invalid', c.id);
      else {
        assert.deepEqual(lib.parseWebhook(c.body).map(strip), c.events, c.id);
        assert.deepEqual(lib.parseWebhook(JSON.parse(c.body)).map(strip), c.events, c.id + ' (object)');
      }
    }
  });

  test(`${label}: handleWebhook`, () => {
    const c = V.webhookSignature[0];
    assert.equal(lib.handleWebhook(c.body, c.header, c.secret).length, 1);
    assert.throws(() => lib.handleWebhook(c.body, 'sha256=' + '0'.repeat(64), c.secret), (e) => e.kind === 'invalid');
  });

  test(`${label}: status order and event keys`, () => {
    for (const c of V.statusOrder) assert.equal(lib.shouldApplyStatus(c.current, c.incoming), c.apply, JSON.stringify(c));
    assert.equal(lib.shouldApplyStatus('sent', 'constructor'), false);
    for (const c of V.eventKey) assert.equal(lib.eventKey(c.event), c.key);
  });
}

test('sha256 and hmac match node:crypto on random input', async () => {
  const { sha256, hmacSha256, toHex } = await import('../dist/esm/sha256.js');
  for (let i = 0; i < 300; i++) {
    const data = randomBytes(i * 7 % 1000);
    const key = randomBytes(i % 150);
    assert.equal(toHex(sha256(data)), createHash('sha256').update(data).digest('hex'));
    assert.equal(toHex(hmacSha256(key, data)), createHmac('sha256', key).update(data).digest('hex'));
  }
});

test('constructor rejects missing key and bad base URL', () => {
  assert.throws(() => new esm.WhatsAppClient({ apiKey: '' }), (e) => e.kind === 'invalid');
  assert.throws(() => new esm.WhatsAppClient({}), (e) => e.kind === 'invalid');
  assert.throws(() => new esm.WhatsAppClient({ apiKey: 'k', baseUrl: 'ftp://x' }), (e) => e.kind === 'invalid');
  const c = new esm.WhatsAppClient({ apiKey: 'k' });
  assert.equal(c.phoneNumberId, null);
});

test('upload over 10 MB is refused before sending', async () => {
  let calls = 0;
  const c = new esm.WhatsAppClient({ apiKey: 'k', phoneNumberId: 'P', transport: async () => { calls++; return { status: 200, headers: {}, body: new Uint8Array() }; } });
  await assert.rejects(c.uploadMedia(new Uint8Array(10 * 1024 * 1024 + 1), 'a.pdf', 'application/pdf'), (e) => e.kind === 'invalid');
  assert.equal(calls, 0);
});

test('the API key never appears in error messages', async () => {
  const c = new esm.WhatsAppClient({ apiKey: 'SECRET-KEY-123', phoneNumberId: 'P', transport: async () => { throw new Error('boom'); } });
  await assert.rejects(c.sendText('9876543210', 'hi'), (e) => !String(e.message).includes('SECRET-KEY-123') && e.kind === 'unknown');
});
