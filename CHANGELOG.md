# Changelog

## 2.0.0 (2026-12-21)

A new library: SMS and WhatsApp in one package, on the current SpringEdge API.

- **SMS:** `SmsClient` / `springEdge.sms`: send DLT SMS to one or many Indian numbers (sender ID per message, automatic Unicode, delivery-report callback URL and label), message status, group status, credit balance, sender IDs, templates; helpers `fillTemplate` (DLT checks), `countParts`, `needsUnicode`, `parseDeliveryReport`, status helpers.
- **WhatsApp:** `WhatsAppClient` / `springEdge.whatsapp`: templates (filled from plain values and checked before sending), text, media by link or upload, reply buttons, lists, link button, location, contacts, reactions, mark as read; status, templates, numbers, connection check; file upload and download; webhook signature check and parsing; idempotency keys.
- One error class, `SpringEdgeError`, with `kind` (invalid, refused, retry, unknown), `smsReason` for SMS and `canFallBackToSms` for a safe WhatsApp-to-SMS fallback. Automatic retry after HTTP 429 only.
- TypeScript types, ESM and CommonJS, Node.js 18+, no dependencies. Tested on Node 18, 20, 22 and 24 with the shared SpringEdge SDK test cases and end-to-end against a mock SpringEdge API.

**Upgrading from 1.x:** 1.x used an old SpringEdge address (`instantalerts.co`). `springedge.messages.send(params, timeout, callback)` still works and now uses the current API; it is deprecated in favour of `new SpringEdge({ apiKey }).sms.send(to, message)`.
