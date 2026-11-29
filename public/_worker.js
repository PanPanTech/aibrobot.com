const formFields = {
  contact: { required: ['name', 'email', 'message'], optional: ['country', 'topic'], checks: ['age_confirm'] },
  wholesale: { required: ['name', 'email', 'company', 'country', 'volume', 'interest'], optional: ['business_website'], checks: ['age_confirm', 'no_misdeclare'] },
  checkout: { required: ['name', 'email', 'country', 'city', 'address', 'postal'], optional: ['phone', 'region', 'notes'], checks: ['age_confirm', 'understand_confirm'] },
};

const maxRequestBytes = 24_000;

function reply(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
}

async function readJSON(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxRequestBytes) {
      await reader.cancel();
      throw new RangeError('Request too large');
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

function cleanInquiry(input) {
  if (!input || typeof input.type !== 'string' || !Object.hasOwn(formFields, input.type)) return null;
  if (typeof input.id !== 'string' || !/^AIB-[0-9a-f]{32}$/i.test(input.id)) return null;
  const { required, optional, checks } = formFields[input.type];
  if (!input.fields || typeof input.fields !== 'object' || input.fields.website) return null;
  if (checks.some((field) => input.fields[field] !== 'on')) return null;

  const fields = Object.fromEntries([...required, ...optional].map((field) => [field, typeof input.fields[field] === 'string' ? input.fields[field].trim() : '']));
  if (required.some((field) => !fields[field]) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email) || fields.email.length > 254) return null;
  if (Object.entries(fields).some(([field, value]) => value.length > (['message', 'interest', 'notes'].includes(field) ? 4_000 : 400))) return null;

  let items = [];
  if (input.type === 'checkout') {
    if (!Array.isArray(input.cart) || !input.cart.length || input.cart.length > 30) return null;
    if (input.cart.some((item) => !item || typeof item.slug !== 'string' || !/^[a-z0-9-]{1,80}$/.test(item.slug) || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 999 || !['', 'Silicone', 'STPE', 'TPE'].includes(item.material) || typeof item.voiceBox !== 'boolean')) return null;
    items = input.cart.map(({ slug, qty, material, voiceBox }) => ({ slug, qty, material, voiceBox }));
  }
  return { id: input.id.toUpperCase(), type: input.type, fields, checks, items };
}

async function receiveInquiry(request, env, url) {
  if (request.method !== 'POST') return reply({ error: 'Use POST to send an inquiry.' }, 405, { Allow: 'POST' });
  if (request.headers.get('Origin') !== url.origin) return reply({ error: 'Send the request from the AIB Robot form.' }, 403);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply({ error: 'Use JSON.' }, 415);

  let input;
  try { input = await readJSON(request); }
  catch (error) { return reply({ error: 'The inquiry could not be read. Check the size of your message.' }, error instanceof RangeError ? 413 : 400); }
  const inquiry = cleanInquiry(input);
  if (!inquiry) return reply({ error: 'Check the required fields, email address and inquiry bag. Messages and notes can contain up to 4,000 characters.' }, 422);

  const { id, type, fields, checks, items } = inquiry;
  const payload = JSON.stringify({ fields, checks, items });
  try {
    const result = await env.INQUIRIES.prepare('INSERT INTO inquiries (id, form_type, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').bind(id, type, payload).run();
    if (!result.meta.changes) {
      const existing = await env.INQUIRIES.prepare('SELECT form_type, payload FROM inquiries WHERE id = ?').bind(id).first();
      if (existing?.form_type !== type || existing.payload !== payload) return reply({ error: 'The request ID is already in use. Reload the form and try again.' }, 409);
    }
    return reply({ id }, result.meta.changes ? 201 : 200);
  } catch {
    return reply({ error: 'We could not receive your inquiry right now. Your form is still here. Please try again.' }, 503);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/.well-known/')) {
      return env.ASSETS.fetch(request);
    }

    if (url.hostname === 'aibrobot.com') {
      const destination = `https://www.aibrobot.com${url.pathname}${url.search}`;
      return Response.redirect(destination, 301);
    }

    if (url.pathname.replace(/\/$/, '') === '/api/inquiries') return receiveInquiry(request, env, url);

    return env.ASSETS.fetch(request);
  },
};
