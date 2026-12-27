import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { webhookVerificationMiddleware } from '../src/webhookVerification.js';

const SECRET = 'test-secret';
// Spacing and the escaped slash matter: re-serialising the parsed JSON would change these bytes.
const BODY = '{ "id": 1, "email": "a@example.com", "note": "caf\u00e9 \\/ shop" }';

const sign = (body, secret = SECRET) =>
  crypto.createHmac('sha256', secret).update(body, 'utf8').digest('base64');

async function post(body, signature) {
  const app = express();
  // Same body parser setup as src/index.js
  app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
  app.post('/webhook', webhookVerificationMiddleware, (req, res) => res.json(req.body));

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (signature) headers['X-Shopify-Hmac-Sha256'] = signature;
    const res = await fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers, body });
    return { status: res.status, data: await res.json() };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test.beforeEach(() => { process.env.SHOPIFY_WEBHOOK_SECRET = SECRET; });

test('accepts a correctly signed webhook and keeps the parsed body', async () => {
  const { status, data } = await post(BODY, sign(BODY));
  assert.equal(status, 200);
  assert.equal(data.id, 1);
});

test('rejects a body changed after signing', async () => {
  const { status } = await post(BODY.replace('"id": 1', '"id": 2'), sign(BODY));
  assert.equal(status, 401);
});

test('rejects a signature made with the wrong secret', async () => {
  const { status } = await post(BODY, sign(BODY, 'wrong-secret'));
  assert.equal(status, 401);
});

test('rejects missing and malformed signatures', async () => {
  assert.equal((await post(BODY)).status, 401);
  assert.equal((await post(BODY, 'not-a-signature')).status, 401);
});
