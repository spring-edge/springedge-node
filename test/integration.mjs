// End-to-end over real HTTP against mock-server (default fetch transport). MOCK_URL=http://127.0.0.1:8787
import assert from 'node:assert/strict';
import http from 'node:http';
import * as lib from '../dist/esm/index.js';

const MOCK = (process.env.MOCK_URL ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const WA_BASE = MOCK + '/v1';
const SMS_BASE = MOCK + '/api';

const ctl = (p, body) => fetch(WA_BASE + p, body ? { method: 'POST', body: JSON.stringify(body) } : {}).then((r) => r.json());
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const rejects = async (p, check, m) => {
  try {
    await p;
    assert.fail(m + ': no error');
  } catch (e) {
    assert.ok(e instanceof lib.SpringEdgeError, m + ': ' + e);
    check(e);
    n++;
  }
};

await ctl('/__mock/reset', {});
const sdk = new lib.SpringEdge({
  apiKey: 'test-key',
  sender: 'SEDEMO',
  phoneNumberId: 'PNID-MOCK',
  wabaId: 'WABA-MOCK',
  smsBaseUrl: SMS_BASE,
  whatsappBaseUrl: WA_BASE,
});
const wa = sdk.whatsapp;
const sms = sdk.sms;

// ------------------------------------------------------------------ WhatsApp
const conn = await wa.testConnection();
ok(conn.ok && conn.phoneNumberFound && conn.verifiedName === 'Mock Business', 'testConnection');
const templates = await wa.listTemplates({ status: 'APPROVED' });
ok(templates.length === 5 && templates.some((t) => t.name === 'order_update'), 'listTemplates');
const tpl = (name) => templates.find((t) => t.name === name);

const key = lib.idempotencyKey('it', 'order', 1042, 'shipped');
const r1 = await wa.sendTemplateWithValues('98765 43210', tpl('order_update'), { body: ['Asha', '#1042'] }, { idempotencyKey: key, reference: 'order-1042' });
const r2 = await wa.sendTemplateWithValues('9876543210', tpl('order_update'), { body: ['Asha', '#1042'] }, { idempotencyKey: key, reference: 'order-1042' });
ok(r1.messageId === r2.messageId && r1.messageStatus === 'accepted', 'idempotent resend returns same id');
ok((await ctl('/__mock/stats')).sends === 1, 'charged once');
const st = await wa.getStatus(r1.messageId);
ok(st.status === 'delivered' && st.reference === 'order-1042' && st.recipient === '919876543210', 'getStatus');

await rejects(wa.sendText('9000000001', 'hi'), (e) => assert.ok(e.kind === 'refused' && e.code === 131047 && e.canFallBackToSms), 'window closed');
ok((await wa.sendText('9876543210', 'hello')).messageId.startsWith('wamid.'), 'sendText in window');
await rejects(
  wa.sendTemplate('9999999999', 'order_update', 'en', lib.buildTemplateComponents(tpl('order_update'), { body: ['A', 'B'] })),
  (e) => assert.ok(e.code === 131026 && e.canFallBackToSms),
  'not on WhatsApp',
);
await rejects(wa.sendTemplate('9876543210', 'no_such', 'en'), (e) => assert.ok(e.code === 132001), 'unknown template');

const pdf = new TextEncoder().encode('%PDF-1.4\n% integration test\n');
const mediaId = await wa.uploadMedia(pdf, 'Invoice 1042.pdf', 'application/pdf');
const info = await wa.getMedia(mediaId);
ok(info.mimeType === 'application/pdf' && info.fileSize === pdf.length, 'upload + getMedia');
ok((await wa.sendTemplateWithValues('9876543210', tpl('invoice_ready'), { header: { id: mediaId }, body: ['Asha'] })).messageId, 'document header by id');
ok(Buffer.from(await wa.downloadMedia(mediaId)).equals(Buffer.from(pdf)), 'download uploaded file');
ok(Buffer.from(await wa.downloadMedia('MEDIA-IN-1')).equals(Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2, 3])), 'download customer file');

await ctl('/__mock/fail-next', { status: 429, headers: { 'Retry-After': '1' }, body: { error: { code: 4, message: 'slow' } } });
const t0 = Date.now();
ok((await wa.sendText('9876543210', 'after rate limit', { idempotencyKey: 'rl-it-1' })).messageId && Date.now() - t0 >= 900, 'retry after 429');
await ctl('/__mock/fail-next', { status: 503, body: { error: { code: 131000, message: 'No answer from WhatsApp' } } });
await rejects(wa.sendText('9876543210', 'x'), (e) => assert.ok(e.kind === 'unknown' && !e.canFallBackToSms), '503 is unknown');

ok((await wa.sendTemplateWithValues('9876543210', tpl('appointment_reminder'), { body: { first_name: 'Asha', date: '31 Dec' } })).messageId, 'named template');
ok((await wa.sendTemplateWithValues('9876543210', tpl('otp'), { body: ['482913'] })).messageId, 'otp template');
ok((await wa.sendButtons('9876543210', 'Tomorrow ok?', [{ id: 'y', title: 'Yes' }, { id: 'n', title: 'No' }])).messageId, 'buttons');
ok((await wa.markRead('wamid.IN-1')) === true, 'markRead');

for (const kind of ['status', 'message']) {
  const s = await ctl('/__mock/webhook-sample?kind=' + kind);
  const ev = lib.handleWebhook(s.body, s.signature, s.secret);
  ok(ev.length === 1 && ev[0].kind === kind, 'webhook ' + kind);
  if (kind === 'message') ok(ev[0].button.id === 'delivery-yes' && ev[0].name === 'Asha', 'button reply parsed');
  ok(!lib.verifySignature(s.body, s.signature, 'wrong-secret'), 'wrong secret refused');
}

const badWa = new lib.WhatsAppClient({ apiKey: 'sms-only-key', phoneNumberId: 'PNID-MOCK', wabaId: 'WABA-MOCK', baseUrl: WA_BASE });
await rejects(badWa.testConnection(), (e) => assert.ok(e.code === 190 && e.kind === 'refused'), 'sms-only key refused for WhatsApp');
const deadWa = new lib.WhatsAppClient({ apiKey: 'k', phoneNumberId: 'P', baseUrl: 'http://127.0.0.1:1/v1', timeoutMs: 2000 });
await rejects(deadWa.sendText('9876543210', 'x'), (e) => assert.ok(e.kind === 'unknown'), 'WhatsApp connection refused is unknown');

// ------------------------------------------------------------------ SMS
ok((await sms.getBalance()) === 100, 'SMS balance 100 after reset');

const smsOnly = new lib.SmsClient({ apiKey: 'sms-only-key', sender: 'SEDEMO', baseUrl: SMS_BASE });
ok((await smsOnly.getBalance()) === 100, 'sms-only-key works for SMS');

const senders = await sms.listSenders();
ok(senders.length === 2 && senders.some((s) => s.name === 'SEDEMO' && s.type === 'Transactional' && s.templateCount === 3), 'listSenders');

const smsTemplates = await sms.listTemplates();
ok(smsTemplates.length === 3 && smsTemplates[0].variables === 1, 'SMS listTemplates');

const otpText = lib.fillTemplate(smsTemplates[0].text, ['482913']);
const sr = await sms.send(['98765 43210', '+91 98765-43210', '9999999999'], otpText);
ok(sr.groupId && sr.messageIds.length === 2 && sr.recipients.length === 2 && sr.status === 'AWAITED-DLR', 'SMS send deduplicates 3 to 2 recipients');

const st1 = await sms.getStatus(sr.messageIds[0]);
ok(st1.status === 'DELIVRD' && lib.isDeliveredStatus(st1.status) && lib.isFinalStatus(st1.status) && st1.recipient === '919876543210', 'SMS getStatus DELIVRD');

const gst = await sms.getGroupStatus(sr.groupId);
ok(gst.length === 2 && gst[0].status === 'DELIVRD' && gst[1].status === 'UNDELIV', 'SMS getGroupStatus 2 rows');

ok((await sms.getBalance()) === 98, 'SMS balance 98');

const hindiText = lib.fillTemplate(smsTemplates[2].text, ['Asha', '#1042']);
ok(lib.needsUnicode(hindiText), 'Hindi template needsUnicode');
const srHi = await sms.send('9876543210', hindiText);
ok(srHi.messageIds.length === 1, 'Hindi template sent with Unicode automatically');

await rejects(
  sms.send('9876543210', 'Not an approved template'),
  (e) => assert.ok(e.kind === 'refused' && e.smsReason === 'message' && e.canFallBackToSms),
  'Invalid Template Match',
);

await rejects(
  sms.send('9876543210', otpText, { sender: 'NOPE12' }),
  (e) => assert.ok(e.kind === 'refused' && e.smsReason === 'account' && e.canFallBackToSms),
  'wrong sender NOPE12',
);

const badSms = new lib.SmsClient({ apiKey: 'WRONG-SECRET-KEY', sender: 'SEDEMO', baseUrl: SMS_BASE });
await rejects(
  badSms.getBalance(),
  (e) => assert.ok(e.kind === 'refused' && e.smsReason === 'account' && !e.message.includes('WRONG-SECRET-KEY') && !String(e.details).includes('WRONG-SECRET-KEY')),
  'wrong key refused/account and key redacted',
);

// Delivery callback received by a local node:http server and parsed by parseDeliveryReport
let resolveDlr;
let rejectDlr;
const dlrPromise = new Promise((resolve, reject) => {
  resolveDlr = resolve;
  rejectDlr = reject;
});
const dlrServer = http.createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://127.0.0.1');
  res.writeHead(200);
  res.end('ok');
  resolveDlr(lib.parseDeliveryReport(u.searchParams));
});
await new Promise((resolve) => dlrServer.listen(0, '127.0.0.1', resolve));
const dlrTimeout = setTimeout(() => rejectDlr(new Error('timed out waiting for SMS delivery callback')), 5000);
try {
  const { port } = dlrServer.address();
  const cbSent = await sms.send('9876543210', otpText, {
    callbackUrl: `http://127.0.0.1:${port}/dlr`,
    label: 'order-1042',
  });
  const report = await dlrPromise;
  ok(
    report.messageId === cbSent.messageIds[0] &&
      report.status === 'DELIVRD' &&
      report.recipient === '919876543210' &&
      report.label === 'order-1042',
    'delivery callback received and parsed',
  );
} finally {
  clearTimeout(dlrTimeout);
  dlrServer.close();
}

await ctl('/__mock/fail-next', { status: 429, headers: { 'Retry-After': '1' }, text: '' });
const s0 = Date.now();
ok((await sms.send('9876543210', otpText)).messageIds.length === 1 && Date.now() - s0 >= 900, 'SMS retry after 429');

await ctl('/__mock/fail-next', { status: 503, text: 'Service Unavailable' });
await rejects(sms.send('9876543210', otpText), (e) => assert.ok(e.kind === 'unknown' && !e.canFallBackToSms), 'SMS 503 is unknown');

const deadSms = new lib.SmsClient({ apiKey: 'test-key', sender: 'SEDEMO', baseUrl: 'http://127.0.0.1:1/api', timeoutMs: 2000 });
await rejects(deadSms.send('9876543210', otpText), (e) => assert.ok(e.kind === 'unknown' && !e.canFallBackToSms), 'SMS connection refused is unknown');

// Legacy 1.x API
const legacyCbReply = await new Promise((resolve, reject) => {
  lib.messages.send(
    { apikey: 'test-key', sender: 'SEDEMO', to: ['9876543210'], message: otpText, format: 'json', baseUrl: SMS_BASE },
    5000,
    (err, reply) => (err ? reject(err) : resolve(reply)),
  );
});
ok(legacyCbReply && legacyCbReply.groupID !== undefined && legacyCbReply.MessageIDs, 'legacy messages.send callback');

const legacyPromiseReply = await lib.messages.send({
  apikey: 'test-key',
  sender: 'SEDEMO',
  to: '9876543210',
  message: otpText,
  format: 'json',
  baseUrl: SMS_BASE,
});
ok(legacyPromiseReply && legacyPromiseReply.groupID !== undefined && legacyPromiseReply.MessageIDs, 'legacy messages.send promise');

console.log(`TypeScript (Node ${process.version}) integration: ${n} checks passed`);
