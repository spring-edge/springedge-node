# SpringEdge SMS and WhatsApp API for Node.js

[![Tests](https://github.com/spring-edge/springedge-node/actions/workflows/ci.yml/badge.svg)](https://github.com/spring-edge/springedge-node/actions/workflows/ci.yml)
![Node 18+](https://img.shields.io/badge/node-18%2B-blue)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

The official Node.js library for [SpringEdge](https://www.springedge.com) messaging:

- **SpringEdge SMS for Node.js**: DLT SMS to Indian numbers with your sender IDs and approved templates, delivery status, credit balance and delivery-report callbacks.
- **SpringEdge WhatsApp for Node.js**: WhatsApp Business templates, text, files, buttons and lists, delivery status, and signed webhooks.

One API key works for both. Node.js 18 or newer, TypeScript types included, no dependencies. Works with `import` and `require`.

## Contents
- [Install](#install)
- [SpringEdge SMS for Node.js](#springedge-sms-for-nodejs)
- [SpringEdge WhatsApp for Node.js](#springedge-whatsapp-for-nodejs)
- [WhatsApp first, SMS if it fails](#whatsapp-first-sms-if-it-fails)
- [Errors](#errors)
- [Settings](#settings)
- [Upgrading from springedge 1.x](#upgrading-from-springedge-1x)
- [Testing your code](#testing-your-code)
- [Support](#support)

## Install

```bash
npm install springedge
```

Until 2.0.0 is on npm, install from the [latest GitHub release](https://github.com/spring-edge/springedge-node/releases/latest) (`npm install ./springedge-2.0.0.tgz`).

You need a SpringEdge account and an API key (SpringEdge panel → Developers → API Keys). Keep the key out of your code:

```js
import { SpringEdge } from 'springedge';           // or: const { SpringEdge } = require('springedge');

const springEdge = new SpringEdge({
  apiKey: process.env.SPRINGEDGE_API_KEY,
  sender: 'SEDEMO',                     // your default SMS sender ID (header)
  phoneNumberId: 'YOUR_PHONE_NUMBER_ID', // WhatsApp, from the SpringEdge panel
  wabaId: 'YOUR_WABA_ID',                // WhatsApp Business Account ID
});
```

## SpringEdge SMS for Node.js

```js
const sms = springEdge.sms;

// Send: the text must match one of your DLT-approved templates for that sender ID.
const r = await sms.send('98765 43210', 'Your OTP is 482913. Do not share it.');
console.log(r.messageIds);                   // ['61-1']

// Several numbers in one request (an array, or text separated by commas)
await sms.send(['9876543210', '+91 91234 56789'], 'Your OTP is 482913. Do not share it.');

// Fill a template from your account instead of typing the text
const [otp] = await sms.listTemplates();     // { text: 'Your OTP is {#var#}. Do not share it.', variables: 1 }
await sms.send('9876543210', fillTemplate(otp.text, ['482913']));

// Another sender ID, a delivery-report callback, Unicode (Hindi etc. is detected automatically)
await sms.send('9876543210', text, {
  sender: 'ABCDEF',
  callbackUrl: 'https://example.com/sms/delivery',
  label: 'order-1042',
});

// Status, balance, sender IDs
const status = await sms.getStatus('61-1');  // { messageId, recipient, status: 'DELIVRD', updatedAt }
isDeliveredStatus(status.status);            // true
const all = await sms.getGroupStatus('61');
const credits = await sms.getBalance();
const senders = await sms.listSenders();     // [{ name, type: 'Transactional' | 'Promotional', templateCount }]
```

Numbers can be written the way people type them (`98765 43210`, `+91-98765-43210`, `098765...`); they are sent as `91XXXXXXXXXX`. SMS goes to Indian mobile numbers.

**Delivery reports.** When you pass `callbackUrl` and `label`, SpringEdge calls your URL with a GET request when the report arrives:

```js
import { parseDeliveryReport, isDeliveredStatus } from 'springedge';

app.get('/sms/delivery', (req, res) => {          // Express
  const report = parseDeliveryReport(req.query);  // { messageId, status, recipient, label }
  if (isDeliveredStatus(report.status)) { /* mark as delivered */ }
  res.sendStatus(200);
});
```

**Helpers:** `countParts(text)` (characters and SMS parts, so you know the credits a message uses), `needsUnicode(text)`, `fillTemplate(template, values)` (checks each value against the DLT rules: not empty, no line break, at most 30 characters), `describeStatus('UNDELIV')`, `isFinalStatus(status)`.

## SpringEdge WhatsApp for Node.js

```js
import { idempotencyKey } from 'springedge';

const wa = springEdge.whatsapp;

// Templates work any time. Pick one from your account and fill it from plain values:
const [template] = await wa.listTemplates({ name: 'order_update', status: 'APPROVED' });  // "Hi {{1}}, order {{2}} has shipped."
const sent = await wa.sendTemplateWithValues('9876543210', template, { body: ['Asha', '#1042'] }, {
  idempotencyKey: idempotencyKey('shop', 1042, 'shipped'),  // a retry is never sent or charged twice
  reference: 'order-1042',                                  // comes back in status and webhooks
});
console.log(sent.messageId);                                // wamid....

// Within 24 hours of the customer's last message you can also send:
await wa.sendText('9876543210', 'Your order has shipped.');
await wa.sendMedia('9876543210', 'document', { link: 'https://example.com/invoice-1042.pdf', filename: 'Invoice 1042.pdf' });
await wa.sendButtons('9876543210', 'Is tomorrow good for delivery?', [{ id: 'yes', title: 'Yes' }, { id: 'change', title: 'Change the date' }]);

// Upload a file (up to 10 MB) and use its id
const mediaId = await wa.uploadMedia(pdfBytes, 'Invoice 1042.pdf', 'application/pdf');

// Status and a connection check that sends nothing
const st = await wa.getStatus(sent.messageId);              // accepted, sent, delivered, read, failed
const check = await wa.testConnection();
```

Template values: `body` as an array (`{{1}}`, `{{2}}`) or an object for named variables (`{{first_name}}`); `header` as `{ text }`, `{ link }` or `{ id }`; `buttons` for URL and copy-code buttons by their place (from 0). Missing or extra values are reported before sending. For authentication (OTP) templates the code is also used for the copy-code button.

**Webhooks.** Check the signature on the raw body, then read flat events:

```js
import { handleWebhook, shouldApplyStatus } from 'springedge';

app.post('/whatsapp/webhook', express.raw({ type: '*/*' }), (req, res) => {
  const events = handleWebhook(req.body, req.get('X-Hub-Signature-256'), process.env.APP_SECRET);
  for (const e of events) {
    if (e.kind === 'status' && shouldApplyStatus(savedStatus, e.status)) { /* save e.status */ }
    if (e.kind === 'message') { /* e.from, e.text, e.button, e.media, ... */ }
  }
  res.sendStatus(200);
});
```

Status updates can arrive twice or out of order: `shouldApplyStatus(current, incoming)` only moves a message forward, and `eventKey(event)` gives a key for spotting repeats.

## WhatsApp first, SMS if it fails

Every error says whether the message certainly did not go out, so a fallback can never send twice:

```js
try {
  await wa.sendTemplateWithValues(phone, template, values, options);
} catch (e) {
  if (e.canFallBackToSms) await sms.send(phone, smsText);   // WhatsApp certainly did not send it
  else { /* 'unknown': it may have been sent; check wa.getStatus() later, do not send again */ }
}
```

## Errors

Everything throws `SpringEdgeError`. `error.kind` tells you what to do:

| Kind | Meaning | What to do |
|---|---|---|
| `invalid` | Bad input or settings, found before sending (`ValidationError`) | Fix the input |
| `refused` | SpringEdge refused it; nothing was sent or charged | Read `error.details`; for SMS, `error.smsReason` is `account` (key, balance, sender ID: stop sending), `promo_hours` (promotional SMS only 9 AM to 9 PM) or `message` (this message only, e.g. *Invalid Template Match*) |
| `retry` | Too many requests (HTTP 429), even after the automatic retries | Try later; `error.retryAfter` has the seconds |
| `unknown` | No clear answer (timeout, server error) | It may have been sent: check the status, never resend blindly |

Only HTTP 429 is retried automatically (up to 2 times, waiting as SpringEdge asks, at most 60 seconds). The API key never appears in an error message.

## Settings

`new SpringEdge({...})` (or `new SmsClient({...})` / `new WhatsAppClient({...})` for one client):

| Setting | Default | |
|---|---|---|
| `apiKey` | required | |
| `sender` | none | Default SMS sender ID |
| `phoneNumberId`, `wabaId` | none | Needed for WhatsApp sending / templates (`springEdge.whatsappFor(id, waba)` for another number) |
| `timeoutMs` | 30000 | Per request |
| `maxRetries` | 2 | Retries after HTTP 429 only |
| `transport` | `fetch` | Plug in your own HTTP client, proxy or test double |
| `smsBaseUrl`, `whatsappBaseUrl` | SpringEdge | For a proxy or a test server |
| `userAgent` | none | Sent as `User-Agent` |

## Upgrading from springedge 1.x

Version 1.x had one call, `springedge.messages.send(params, timeout, callback)`, and used an old SpringEdge address. It still works in 2.x, now through the current API:

```js
const springedge = require('springedge');
springedge.messages.send({ apikey: KEY, sender: 'SEDEMO', to: ['919876543210'], message: 'Your OTP is 1234. Do not share it.', format: 'json' },
  5000, (err, reply) => { /* reply = { groupID, MessageIDs, status } */ });
```

It is deprecated: move to `new SpringEdge({ apiKey }).sms.send(to, message)` when you can.

## Testing your code

Pass your own `transport` to return canned replies without calling SpringEdge. This repository also has a mock SpringEdge API (`node mock-server/server.mjs 8787`) that behaves like the real one for SMS (`http://127.0.0.1:8787/api`) and WhatsApp (`http://127.0.0.1:8787/v1`, key `test-key`, phone number ID `PNID-MOCK`, WABA ID `WABA-MOCK`).

Run the tests: `npm ci && npm run build && npm test` (shared test cases used by all SpringEdge SDKs), then with the mock running `MOCK_URL=http://127.0.0.1:8787 npm run test:integration`.

## Support

- SpringEdge: [springedge.com](https://www.springedge.com), contact@springedge.com
- Bugs and requests: [GitHub issues](https://github.com/spring-edge/springedge-node/issues)
- Security: see [SECURITY.md](SECURITY.md)

MIT licensed. See [LICENSE](LICENSE).
