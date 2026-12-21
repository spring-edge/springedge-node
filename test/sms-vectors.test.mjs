// Runs the shared SMS cases in ./spec/sms-vectors.json against the built library (dist/esm and dist/cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as esm from '../dist/esm/index.js';

const cjs = createRequire(import.meta.url)('../dist/cjs/index.js');
const V = JSON.parse(readFileSync(new URL('./spec/sms-vectors.json', import.meta.url), 'utf8'));

function responseFor(r) {
  if (r.throw) return { throw: r.throw };
  const headers = {};
  for (const [k, v] of Object.entries(r.headers ?? {})) headers[k.toLowerCase()] = v;
  const text = r.json !== undefined ? JSON.stringify(r.json) : (r.text ?? '');
  return { status: r.status, headers, body: new TextEncoder().encode(text) };
}

function mergeConfig(base, override) {
  const merged = { ...base, ...(override ?? {}) };
  for (const k of Object.keys(merged)) {
    if (merged[k] === null) delete merged[k];
  }
  return merged;
}

for (const [label, lib] of [['esm', esm], ['cjs', cjs]]) {
  test(`${label}: smsPhone`, () => {
    for (const c of V.smsPhone) {
      if (c.error) {
        assert.throws(
          () => lib.normalizeIndianMobile(c.input),
          (e) => e instanceof lib.SpringEdgeError && e.kind === 'invalid',
          JSON.stringify(c.input),
        );
      } else {
        assert.equal(lib.normalizeIndianMobile(c.input), c.output, JSON.stringify(c.input));
      }
    }
  });

  test(`${label}: recipients`, () => {
    for (const c of V.recipients) {
      if (c.error) {
        assert.throws(
          () => lib.smsRecipients(c.input),
          (e) => e instanceof lib.SpringEdgeError && e.kind === 'invalid',
          JSON.stringify(c.input),
        );
      } else {
        assert.deepEqual(lib.smsRecipients(c.input), c.output, JSON.stringify(c.input));
      }
    }
  });

  test(`${label}: needsUnicode`, () => {
    for (const c of V.needsUnicode) {
      assert.equal(lib.needsUnicode(c.text), c.unicode, JSON.stringify(c.text));
    }
  });

  test(`${label}: countParts`, () => {
    for (const c of V.countParts) {
      assert.deepEqual(lib.countParts(c.text), c.result, JSON.stringify(c.text));
    }
  });

  test(`${label}: fillTemplate`, () => {
    for (const c of V.fillTemplate) {
      if (c.error) {
        assert.throws(
          () => lib.fillTemplate(c.template, c.values),
          (e) => e instanceof lib.SpringEdgeError && e.kind === 'invalid',
          JSON.stringify(c),
        );
      } else {
        assert.equal(lib.fillTemplate(c.template, c.values), c.output, JSON.stringify(c));
      }
    }
  });

  test(`${label}: deliveryReport`, () => {
    for (const c of V.deliveryReport) {
      if (c.error) {
        assert.throws(
          () => lib.parseDeliveryReport(c.params),
          (e) => e instanceof lib.SpringEdgeError && e.kind === 'invalid',
          JSON.stringify(c),
        );
      } else {
        assert.deepEqual(lib.parseDeliveryReport(c.params), c.result, JSON.stringify(c));
      }
    }
  });

  test(`${label}: statusInfo`, () => {
    for (const c of V.statusInfo) {
      assert.equal(lib.isFinalStatus(c.status), c.final, `final ${c.status}`);
      assert.equal(lib.isDeliveredStatus(c.status), c.delivered, `delivered ${c.status}`);
      assert.equal(lib.describeStatus(c.status), c.description, `description ${c.status}`);
    }
  });

  test(`${label}: smsReason`, () => {
    for (const c of V.smsReason) {
      assert.equal(lib.smsErrorReason(c.text), c.reason, JSON.stringify(c.text));
    }
  });

  for (const r of V.requests) {
    test(`${label}: request ${r.id}`, async () => {
      const sent = [];
      const sleeps = [];
      const queue = r.responses.map(responseFor);
      const client = new lib.SmsClient({
        ...mergeConfig(V.config, r.config),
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
        result = await client[r.call](...r.args);
      } catch (e) {
        error = e;
      }

      if (r.error) {
        assert.ok(error, 'expected an error');
        assert.ok(error instanceof lib.SpringEdgeError, String(error));
        for (const [k, v] of Object.entries(r.error)) {
          assert.deepEqual(error[k], v, `error.${k}`);
        }
      } else {
        if (error) throw error;
        assert.deepEqual(result, r.result);
      }

      assert.equal(sent.length, r.expect.length, 'number of requests');
      r.expect.forEach((ex, i) => {
        const req = sent[i];
        assert.notEqual(req.method, 'GET', 'GET is never used for SMS');
        assert.equal(req.method, ex.method);
        assert.equal(req.url, ex.url);
        for (const [k, v] of Object.entries(ex.headers ?? {})) {
          assert.equal(req.headers[k], v, `header ${k}`);
        }
        for (const k of ex.headersAbsent ?? []) {
          assert.equal(req.headers[k], undefined, `header ${k} absent`);
        }
        if (ex.form !== undefined) {
          const sp = new URLSearchParams(Buffer.from(req.body).toString('utf8'));
          const keys = [...sp.keys()];
          assert.equal(keys[0], 'apikey', 'apikey must be first form parameter');
          assert.equal(keys[keys.length - 1], 'format', 'format must be last form parameter');
          const form = Object.fromEntries(sp);
          assert.deepEqual(form, ex.form);
        }
      });
      assert.deepEqual(sleeps, r.sleeps ?? []);
    });
  }
}
