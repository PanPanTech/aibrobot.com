// Local test for public/_worker.js inquiry forwarding. Mocks D1 and fetch; it never calls the live unified inquiry endpoint.
// Run: npm run test:inquiry
import assert from 'node:assert/strict';
import worker from '../public/_worker.js';

const ORIGIN = 'https://www.aibrobot.com';
const FORWARD_URL = 'https://inquiry.panpantechnology.com/api/inquiries';

function mockD1() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              if (!sql.startsWith('INSERT')) throw new Error(`unexpected SQL ${sql}`);
              const [id, form_type, payload] = args;
              if (rows.has(id)) return { meta: { changes: 0 } };
              rows.set(id, { form_type, payload });
              return { meta: { changes: 1 } };
            },
            async first() { return rows.get(args[0]) || null; },
          };
        },
      };
    },
  };
}

let calls = [];
let nextResponse = () => Response.json({ ok: true, sync_status: 'zoho_synced', zoho: 'success', feishu: 'success', warnings: [] });
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init, body: JSON.parse(init.body) });
  return nextResponse();
};
const logged = { error: [], warn: [], log: [] };
for (const level of Object.keys(logged)) console[level] = (...args) => logged[level].push(args.join(' '));

function newId() { return 'AIB-' + crypto.randomUUID().replace(/-/g, '').toUpperCase(); }

async function submit(record, env) {
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const response = await worker.fetch(new Request(`${ORIGIN}/api/inquiries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify(record),
  }), env, ctx);
  await Promise.all(pending);
  return { status: response.status, body: await response.json(), waited: pending.length };
}

const meta = {
  page_url: `${ORIGIN}/contact/?utm_source=google`,
  page_title: 'Contact | AIB Robot',
  language: 'en',
  utm_source: 'google',
  utm_medium: 'cpc',
  utm_campaign: 'winter',
};

// 1. Contact form: forwarded once with mapped fields and no Origin header.
{
  calls = [];
  const env = { INQUIRIES: mockD1() };
  const id = newId();
  const record = { id, type: 'contact', meta, fields: { name: 'Test Buyer', email: 'buyer@example.com', message: 'Is the head able to talk?', country: 'Germany', topic: 'AI expression head', age_confirm: 'on' } };
  const result = await submit(record, env);
  assert.equal(result.status, 201);
  assert.equal(result.body.id, id);
  assert.equal(result.waited, 1, 'forward runs through ctx.waitUntil');
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, FORWARD_URL);
  assert.equal(call.init.method, 'POST');
  assert.equal(new Headers(call.init.headers).get('Origin'), null);
  assert.deepEqual(call.body, {
    name: 'Test Buyer',
    email: 'buyer@example.com',
    company: '',
    country: 'Germany',
    phone: '',
    product_interest: 'AI expression head',
    quantity: '',
    message: `Form: Contact form (contact)\nAIB request ID: ${id}\n\nIs the head able to talk?`,
    lead_brand: 'AIB Robot',
    site_domain: 'www.aibrobot.com',
    page_url: meta.page_url,
    page_title: 'Contact | AIB Robot',
    language: 'en',
    market: 'global',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'winter',
  });
  assert.deepEqual(JSON.parse(env.INQUIRIES.rows.get(id).payload).meta, meta, 'D1 backup keeps page context');

  // Retry with the same ID: stored once, not forwarded again.
  calls = [];
  const retry = await submit(record, env);
  assert.equal(retry.status, 200);
  assert.equal(calls.length, 0, 'retry does not create a second lead');
}

// 2. Wholesale: company, quantity, interest.
{
  calls = [];
  const env = { INQUIRIES: mockD1() };
  const id = newId();
  await submit({ id, type: 'wholesale', fields: { name: 'Shop Owner', email: 'shop@example.com', company: 'Studio GmbH', country: 'Austria', volume: '10-20 units / quarter', interest: 'STPE figures', business_website: 'https://studio.example', age_confirm: 'on', no_misdeclare: 'on' } }, env);
  const body = calls[0].body;
  assert.equal(body.company, 'Studio GmbH');
  assert.equal(body.quantity, '10-20 units / quarter');
  assert.equal(body.product_interest, 'STPE figures');
  assert.equal(body.page_url, `${ORIGIN}/wholesale/`, 'falls back to the form page without meta');
  assert.equal(body.language, 'en');
  assert.match(body.message, /Business website: https:\/\/studio\.example/);
  assert.ok(!('utm_source' in body));
}

// 3. Checkout: bag summary, total quantity, address in message; foreign page_url is ignored.
{
  calls = [];
  const env = { INQUIRIES: mockD1() };
  const id = newId();
  await submit({
    id, type: 'checkout', meta: { page_url: 'https://evil.example/x', page_title: 'Order request | AIB Robot' },
    fields: { name: 'Order Person', email: 'order@example.com', phone: '+1 555 0100', country: 'United States', city: 'Austin', region: 'TX', address: '1 Main St', postal: '78701', notes: 'Discreet box please', age_confirm: 'on', understand_confirm: 'on' },
    cart: [{ slug: 'wm-164-f-1068', qty: 1, material: '', voiceBox: false }, { slug: 'stpe-160-a', qty: 2, material: 'STPE', voiceBox: true }],
  }, env);
  const body = calls[0].body;
  assert.equal(body.product_interest, 'wm-164-f-1068 x1; stpe-160-a (STPE) + AI voice box x2');
  assert.equal(body.quantity, '3');
  assert.equal(body.phone, '+1 555 0100');
  assert.equal(body.page_url, `${ORIGIN}/checkout/`);
  assert.match(body.message, /Ship to:\n1 Main St\nAustin, TX, 78701\nUnited States/);
  assert.match(body.message, /Notes: Discreet box please/);
}

// 4. Unified endpoint fails: visitor still gets success, error is logged, D1 row kept.
for (const failure of [
  () => Response.json({ ok: false, error: 'all_integrations_failed' }, { status: 502 }),
  () => { throw new TypeError('network down'); },
]) {
  calls = [];
  logged.error = [];
  nextResponse = failure;
  const env = { INQUIRIES: mockD1() };
  const id = newId();
  const result = await submit({ id, type: 'contact', fields: { name: 'Fail Case', email: 'f@example.com', message: 'hi', age_confirm: 'on' } }, env);
  assert.equal(result.status, 201);
  assert.ok(env.INQUIRIES.rows.has(id));
  assert.equal(logged.error.length, 1);
  assert.match(logged.error[0], new RegExp(`Inquiry forward failed for ${id}`));
}

// 5. Invalid input is still rejected before any forward.
{
  calls = [];
  const result = await submit({ id: newId(), type: 'contact', fields: { name: 'X', email: 'bad', message: 'hi', age_confirm: 'on' } }, { INQUIRIES: mockD1() });
  assert.equal(result.status, 422);
  assert.equal(calls.length, 0);
}

process.stdout.write('inquiry forward tests passed\n');
