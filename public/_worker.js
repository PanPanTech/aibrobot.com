const formFields = {
  contact: { required: ['name', 'email', 'message'], optional: ['country', 'topic'], checks: ['age_confirm'] },
  wholesale: { required: ['name', 'email', 'company', 'country', 'volume', 'interest'], optional: ['business_website'], checks: ['age_confirm', 'no_misdeclare'] },
  checkout: { required: ['name', 'email', 'country', 'city', 'address', 'postal'], optional: ['phone', 'region', 'notes'], checks: ['age_confirm', 'understand_confirm'] },
};

const maxRequestBytes = 24_000;
const defaultForwardURL = 'https://inquiry.panpantechnology.com/api/inquiries';
const forwardTimeoutMs = 20_000;
const metaFields = ['page_url', 'page_title', 'language', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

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
  return { id: input.id.toUpperCase(), type: input.type, fields, checks, items, meta: cleanMeta(input.meta) };
}

// Page context sent by the form script. Optional: a missing or odd value is dropped, never a reason to reject the inquiry.
function cleanMeta(input) {
  const meta = {};
  if (!input || typeof input !== 'object') return meta;
  for (const field of metaFields) {
    const value = typeof input[field] === 'string' ? input[field].trim() : '';
    if (value && value.length <= (field === 'page_url' ? 1_000 : 300)) meta[field] = value;
  }
  return meta;
}

const formLabels = { contact: 'Contact form', wholesale: 'Wholesale inquiry', checkout: 'Order request (checkout)' };

// Maps a stored inquiry to the PanPanTech unified inquiry fields (Zoho CRM + Feishu).
function unifiedPayload({ id, type, fields, items, meta }, url) {
  const origin = url.origin;
  let pageURL = `${origin}/${type}/`;
  try { if (meta.page_url && new URL(meta.page_url).origin === origin) pageURL = meta.page_url; } catch { /* keep the form page */ }

  let productInterest = '';
  let quantity = '';
  const lines = [`Form: ${formLabels[type]} (${type})`, `AIB request ID: ${id}`];
  if (type === 'contact') {
    productInterest = fields.topic;
    lines.push('', fields.message);
  } else if (type === 'wholesale') {
    productInterest = fields.interest;
    quantity = fields.volume;
    if (fields.business_website) lines.push(`Business website: ${fields.business_website}`);
    lines.push('', `Interest: ${fields.interest}`, `Volume: ${fields.volume}`);
  } else {
    const summary = items.map((item) => `${item.slug}${item.material ? ` (${item.material})` : ''}${item.voiceBox ? ' + AI voice box' : ''} x${item.qty}`);
    productInterest = summary.join('; ');
    quantity = String(items.reduce((sum, item) => sum + item.qty, 0));
    lines.push('', 'Inquiry bag:', ...summary.map((line) => `- ${line}`));
    lines.push('', 'Ship to:', fields.address, [fields.city, fields.region, fields.postal].filter(Boolean).join(', '), fields.country);
    if (fields.notes) lines.push('', `Notes: ${fields.notes}`);
  }

  const payload = {
    name: fields.name,
    email: fields.email,
    company: fields.company || '',
    country: fields.country || '',
    phone: fields.phone || '',
    product_interest: productInterest.slice(0, 1_000),
    quantity,
    message: lines.join('\n').trim(),
    lead_brand: 'AIB Robot',
    site_domain: url.hostname,
    page_url: pageURL,
    page_title: meta.page_title || formLabels[type],
    language: meta.language || 'en',
    market: 'global',
  };
  for (const field of metaFields.filter((name) => name.startsWith('utm_'))) if (meta[field]) payload[field] = meta[field];
  return payload;
}

// Server-to-server call without an Origin header. The D1 row is the backup, so a failure is logged and never shown to the visitor.
async function forwardInquiry(inquiry, url, env) {
  const endpoint = env.INQUIRY_FORWARD_URL || defaultForwardURL;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(unifiedPayload(inquiry, url)),
      signal: AbortSignal.timeout(forwardTimeoutMs),
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* reported below */ }
    if (!response.ok || !body?.ok) {
      console.error(`Inquiry forward failed for ${inquiry.id}: HTTP ${response.status} ${text.slice(0, 500)}`);
      return { ok: false, status: response.status };
    }
    if (body.sync_status !== 'zoho_synced') console.warn(`Inquiry ${inquiry.id} forwarded with sync_status=${body.sync_status}: ${JSON.stringify(body.warnings || []).slice(0, 500)}`);
    else console.log(`Inquiry ${inquiry.id} forwarded: ${body.sync_status}`);
    return { ok: true, status: response.status, sync_status: body.sync_status };
  } catch (error) {
    console.error(`Inquiry forward failed for ${inquiry.id}: ${error?.name || 'Error'} ${error?.message || error}`);
    return { ok: false, error: String(error?.message || error) };
  }
}

async function receiveInquiry(request, env, url, ctx) {
  if (request.method !== 'POST') return reply({ error: 'Use POST to send an inquiry.' }, 405, { Allow: 'POST' });
  if (request.headers.get('Origin') !== url.origin) return reply({ error: 'Send the request from the AIB Robot form.' }, 403);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply({ error: 'Use JSON.' }, 415);

  let input;
  try { input = await readJSON(request); }
  catch (error) { return reply({ error: 'The inquiry could not be read. Check the size of your message.' }, error instanceof RangeError ? 413 : 400); }
  const inquiry = cleanInquiry(input);
  if (!inquiry) return reply({ error: 'Check the required fields, email address and inquiry bag. Messages and notes can contain up to 4,000 characters.' }, 422);

  const { id, type, fields, checks, items, meta } = inquiry;
  const payload = JSON.stringify({ fields, checks, items, meta });
  try {
    const result = await env.INQUIRIES.prepare('INSERT INTO inquiries (id, form_type, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').bind(id, type, payload).run();
    if (!result.meta.changes) {
      const existing = await env.INQUIRIES.prepare('SELECT form_type, payload FROM inquiries WHERE id = ?').bind(id).first();
      if (existing?.form_type !== type || existing.payload !== payload) return reply({ error: 'The request ID is already in use. Reload the form and try again.' }, 409);
    } else {
      // Only a new row is forwarded, so a retried submission does not create a second lead.
      const forwarding = forwardInquiry(inquiry, url, env);
      if (ctx?.waitUntil) ctx.waitUntil(forwarding);
      else await forwarding;
    }
    return reply({ id }, result.meta.changes ? 201 : 200);
  } catch {
    return reply({ error: 'We could not receive your inquiry right now. Your form is still here. Please try again.' }, 503);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/.well-known/')) {
      return env.ASSETS.fetch(request);
    }

    if (url.hostname === 'aibrobot.com') {
      const destination = `https://www.aibrobot.com${url.pathname}${url.search}`;
      return Response.redirect(destination, 301);
    }

    if (url.pathname.replace(/\/$/, '') === '/api/inquiries') return receiveInquiry(request, env, url, ctx);

    return env.ASSETS.fetch(request);
  },
};
