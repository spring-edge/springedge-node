// Unit tests for SmsClient, SpringEdge, legacy 1.x API, exports, and error redaction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as esm from '../dist/esm/index.js';

const cjs = createRequire(import.meta.url)('../dist/cjs/index.js');

const okJson = (obj) => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(obj)),
});

for (const [label, lib] of [['esm', esm], ['cjs', cjs]]) {
  test(`${label}: public exports and VERSION`, () => {
    assert.equal(lib.VERSION, '2.0.0');
    assert.equal(lib.default, undefined);
    assert.equal(lib.SpringEdgeWhatsAppError, lib.SpringEdgeError);
    assert.equal(typeof lib.SpringEdge, 'function');
    assert.equal(typeof lib.SmsClient, 'function');
    assert.equal(typeof lib.WhatsAppClient, 'function');
    assert.equal(typeof lib.messages?.send, 'function');
    assert.equal(lib.SMS_STATUSES.DELIVRD.delivered, true);
  });

  test(`${label}: SmsClient constructor rejects missing key and bad base URL`, () => {
    assert.throws(() => new lib.SmsClient(), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SmsClient({}), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SmsClient({ apiKey: '' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SmsClient({ apiKey: '   ' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SmsClient({ apiKey: 'k', baseUrl: 'ftp://example.com' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SmsClient({ apiKey: 'k', baseUrl: '' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SmsClient({ apiKey: 'k', timeoutMs: 0 }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    const c = new lib.SmsClient({ apiKey: ' k ', sender: '  ' });
    assert.equal(c.sender, null);
  });

  test(`${label}: SpringEdge constructor rejects missing key and bad base URLs`, () => {
    assert.throws(() => new lib.SpringEdge(), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SpringEdge({}), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SpringEdge({ apiKey: '' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SpringEdge({ apiKey: '   ' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SpringEdge({ apiKey: 'k', smsBaseUrl: 'ftp://x' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
    assert.throws(() => new lib.SpringEdge({ apiKey: 'k', whatsappBaseUrl: 'ftp://x' }), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
  });

  test(`${label}: API key never appears in SMS error messages`, async () => {
    const secret = 'SECRET+KEY/123';
    const netClient = new lib.SmsClient({
      apiKey: secret,
      sender: 'SEDEMO',
      transport: async () => {
        throw new Error(`connect failed for apikey=${secret}&enc=${encodeURIComponent(secret)}`);
      },
    });
    await assert.rejects(
      netClient.send('9876543210', 'Hi'),
      (e) =>
        e instanceof lib.SpringEdgeError &&
        e.kind === 'unknown' &&
        !e.message.includes(secret) &&
        !e.message.includes(encodeURIComponent(secret)) &&
        !String(e.details).includes(secret),
    );

    const authClient = new lib.SmsClient({
      apiKey: secret,
      sender: 'SEDEMO',
      transport: async () => okJson({ error: `Invalid API Key: ${secret}` }),
    });
    await assert.rejects(
      authClient.send('9876543210', 'Hi'),
      (e) =>
        e instanceof lib.SpringEdgeError &&
        e.kind === 'refused' &&
        e.smsReason === 'account' &&
        !e.message.includes(secret) &&
        !String(e.details).includes(secret),
    );
  });

  test(`${label}: SpringEdge passes sender, base URLs, and whatsappFor settings through`, async () => {
    const calls = [];
    const sdk = new lib.SpringEdge({
      apiKey: 'my-key',
      sender: 'SEDEMO',
      phoneNumberId: 'PN-1',
      wabaId: 'WABA-1',
      smsBaseUrl: 'https://sms.example/api/',
      whatsappBaseUrl: 'https://wa.example/v1/',
      userAgent: 'sdk-test/1.0',
      transport: async (req) => {
        calls.push(req);
        if (req.url.includes('/web/send')) return okJson({ groupID: 1, MessageIDs: '1-1', status: 'AWAITED-DLR' });
        if (req.url.includes('/messages')) return okJson({ messaging_product: 'whatsapp', contacts: [], messages: [{ id: 'wamid.1' }] });
        return okJson({ data: [] });
      },
    });

    assert.equal(sdk.sms.sender, 'SEDEMO');
    assert.equal(sdk.whatsapp.phoneNumberId, 'PN-1');
    assert.equal(sdk.whatsapp.wabaId, 'WABA-1');

    await sdk.sms.send('9876543210', 'Hello');
    assert.equal(calls[0].url, 'https://sms.example/api/web/send');
    assert.equal(calls[0].headers['user-agent'], 'sdk-test/1.0');
    assert.equal(new URLSearchParams(Buffer.from(calls[0].body).toString('utf8')).get('sender'), 'SEDEMO');

    await sdk.whatsapp.sendText('9876543210', 'Hi');
    assert.equal(calls[1].url, 'https://wa.example/v1/PN-1/messages');
    assert.equal(calls[1].headers['user-agent'], 'sdk-test/1.0');

    const alt = sdk.whatsappFor('PN-2', 'WABA-2');
    assert.equal(alt.phoneNumberId, 'PN-2');
    assert.equal(alt.wabaId, 'WABA-2');
    await alt.sendText('9876543210', 'Hi');
    assert.equal(calls[2].url, 'https://wa.example/v1/PN-2/messages');

    // Eagerly created whatsapp throws ValidationError when IDs are omitted
    const minimal = new lib.SpringEdge({ apiKey: 'my-key' });
    assert.equal(minimal.whatsapp.phoneNumberId, null);
    await assert.rejects(minimal.whatsapp.sendText('9876543210', 'Hi'), (e) => e instanceof lib.ValidationError && e.kind === 'invalid');
  });

  test(`${label}: parseDeliveryReport supports URLSearchParams and array values`, () => {
    const fromParams = lib.parseDeliveryReport(new URLSearchParams('messageid=61-1&messageid=61-2&status=DELIVRD&label=otp'));
    assert.deepEqual(fromParams, { messageId: '61-1', status: 'DELIVRD', recipient: null, label: 'otp' });

    const fromArrays = lib.parseDeliveryReport({
      messageid: ['61-9', '61-10'],
      status: ['UNDELIV'],
      recipient: ['919876543210'],
      label: [' ', 'ignored'],
    });
    assert.deepEqual(fromArrays, { messageId: '61-9', status: 'UNDELIV', recipient: '919876543210', label: null });
  });

  test(`${label}: legacy messages.send supports timeout omitted, to array, recipients alias, and callback errors`, async () => {
    const requests = [];
    const transport = async (req) => {
      requests.push(req);
      return okJson({ groupID: 42, MessageIDs: '42-1,42-2', status: 'AWAITED-DLR' });
    };

    // Timeout omitted (callback second), to as array
    const reply1 = await new Promise((resolve, reject) => {
      lib.messages.send(
        { apikey: 'leg-key', sender: 'SEDEMO', to: ['9876543210', '+91 91234 56789'], message: 'Hello', format: 'json', transport },
        (err, reply) => (err ? reject(err) : resolve(reply)),
      );
    });
    assert.deepEqual(reply1, { groupID: 42, MessageIDs: '42-1,42-2', status: 'AWAITED-DLR' });
    assert.equal(requests[0].timeoutMs, 30000);
    const form1 = new URLSearchParams(Buffer.from(requests[0].body).toString('utf8'));
    assert.equal(form1.get('to'), '919876543210,919123456789');

    // recipients alias with explicit timeout
    const reply2 = await lib.messages.send(
      { apikey: 'leg-key', sender: 'SEDEMO', recipients: ['9876543210', '9876543210'], message: 'नमस्ते', transport },
      5000,
    );
    assert.equal(reply2.groupID, 42);
    assert.equal(requests[1].timeoutMs, 5000);
    const form2 = new URLSearchParams(Buffer.from(requests[1].body).toString('utf8'));
    assert.equal(form2.get('to'), '919876543210');
    assert.equal(form2.get('unicode'), '1');

    // API refusal error passed to callback
    const cbErr = await new Promise((resolve) => {
      lib.messages.send(
        {
          apikey: 'leg-key',
          sender: 'SEDEMO',
          to: '9876543210',
          message: 'Bad',
          transport: async () => okJson({ error: 'Invalid Template Match' }),
        },
        (err, reply) => {
          assert.equal(reply, undefined);
          resolve(err);
        },
      );
    });
    assert.ok(cbErr instanceof lib.SpringEdgeError);
    assert.equal(cbErr.kind, 'refused');
    assert.equal(cbErr.smsReason, 'message');

    // Invalid input passed to callback (not thrown synchronously)
    const invalidCbErr = await new Promise((resolve) => {
      lib.messages.send({ apikey: '', sender: 'SEDEMO', to: '9876543210', message: 'Hi' }, (err) => resolve(err));
    });
    assert.ok(invalidCbErr instanceof lib.SpringEdgeError);
    assert.equal(invalidCbErr.kind, 'invalid');

    // Invalid input in Promise mode rejects without throwing synchronously
    const p = lib.messages.send({ apikey: '', sender: 'SEDEMO', to: '9876543210', message: 'Hi' });
    await assert.rejects(p, (e) => e instanceof lib.SpringEdgeError && e.kind === 'invalid');
  });
}
