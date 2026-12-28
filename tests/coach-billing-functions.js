'use strict';
// Multi-coach (plan: "CSL multi-coach: cobro por suscripción") — lógica de
// SERVIDOR de las 4 Netlify Functions nuevas de Stripe. Mockea Supabase
// (fetch) y el SDK de Stripe (require.cache) — nunca pega contra Stripe ni
// Supabase de verdad, mismo criterio que tests/push-notifications.js.
//
// Cubre:
// 1. create-checkout-session.js: crea un customer de Stripe nuevo si el
//    coach no tiene uno, busca el Price por lookup_key y devuelve la URL
//    de la Checkout Session. Si ya tenía stripe_customer_id, lo reusa.
//    Tier/currency inválidos -> 400. Coach inexistente -> 404.
// 2. create-portal-session.js: devuelve la URL del Customer Portal si el
//    coach ya tiene stripe_customer_id; sin eso, 404 explicativo.
// 3. stripe-webhook.js: firma inválida -> 400 sin tocar nada.
//    checkout.session.completed activa la cuenta (guarda customer/sub,
//    billing_status:'active', tier, currency). customer.subscription.
//    updated/deleted y invoice.payment_failed sincronizan el estado.
// 4. billing-tier-check.js: vence la prueba si coach_trial_ends_at ya pasó
//    sin suscripción; si el tramo real (según alumnos) cambió para un
//    coach activo, actualiza el Price de la suscripción en Stripe.

const assert = require('assert');
const path = require('path');
const Module = require('module');

// 'stripe' vive en netlify/functions/node_modules (ahí es donde Netlify lo
// instala e importan las funciones) — no es resoluble desde tests/ sin decirle
// dónde buscar.
const FUNCTIONS_DIR = path.join(__dirname, '..', 'netlify', 'functions');
const STRIPE_PATH = require.resolve('stripe', { paths: [FUNCTIONS_DIR] });

function withFakeStripe(fakeClient, fn){
  const prev = require.cache[STRIPE_PATH];
  require.cache[STRIPE_PATH] = {
    id: STRIPE_PATH, filename: STRIPE_PATH, loaded: true,
    exports: function FakeStripe(){ return fakeClient; },
    paths: Module._nodeModulePaths(path.dirname(STRIPE_PATH)),
  };
  try { return fn(); } finally {
    if(prev) require.cache[STRIPE_PATH] = prev; else delete require.cache[STRIPE_PATH];
  }
}

function freshRequire(modPath){
  const resolved = require.resolve(modPath);
  delete require.cache[resolved];
  return require(resolved);
}

async function testCreateCheckoutSession(){
  process.env.STRIPE_SECRET_KEY = 'sk_fake';
  const patchCalls = [];
  const stripeCalls = { customersCreate: [], pricesList: [], sessionsCreate: [] };
  const fakeStripe = {
    customers: { create: async (p) => { stripeCalls.customersCreate.push(p); return { id: 'cus_nuevo' }; } },
    prices: { list: async (p) => { stripeCalls.pricesList.push(p); return { data: [{ id: `price_${p.lookup_keys[0]}` }] }; } },
    checkout: { sessions: { create: async (p) => { stripeCalls.sessionsCreate.push(p); return { url: 'https://checkout.stripe.com/fake-session' }; } } },
  };

  global.fetch = async (url, opts) => {
    if(String(url).includes('/profiles?') && (!opts || opts.method !== 'PATCH')){
      if(String(url).includes('coach-sin-customer')) return { ok: true, json: async () => ([{ email: 'nueva@test.com', full_name: 'Nueva Coach', stripe_customer_id: null }]) };
      if(String(url).includes('coach-con-customer')) return { ok: true, json: async () => ([{ email: 'ya@test.com', full_name: 'Ya Tiene', stripe_customer_id: 'cus_existente' }]) };
      return { ok: true, json: async () => ([]) };
    }
    if(opts && opts.method === 'PATCH'){ patchCalls.push({ url, body: JSON.parse(opts.body) }); return { ok: true, json: async () => ([]) }; }
    return { ok: true, json: async () => ([]) };
  };

  await withFakeStripe(fakeStripe, async () => {
    const handler = freshRequire('../netlify/functions/create-checkout-session.js').handler;

    // --- 1. Coach sin stripe_customer_id: crea uno nuevo y lo guarda ---
    patchCalls.length = 0; stripeCalls.customersCreate.length = 0;
    let res = await handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ coachId: 'coach-sin-customer', tier: '0_5', currency: 'usd' }) });
    assert.strictEqual(res.statusCode, 200, `Debería responder 200, salió: ${res.body}`);
    assert.strictEqual(JSON.parse(res.body).url, 'https://checkout.stripe.com/fake-session');
    assert.strictEqual(stripeCalls.customersCreate.length, 1, 'Sin stripe_customer_id debería crear un customer nuevo en Stripe');
    assert.ok(patchCalls.some(c => c.body.stripe_customer_id === 'cus_nuevo'), 'Debería guardar el nuevo stripe_customer_id en profiles');
    assert.strictEqual(stripeCalls.pricesList[0].lookup_keys[0], 'coach_0_5_usd', 'Debería buscar el precio por el lookup_key del tramo+moneda');

    // --- 2. Coach que YA tiene stripe_customer_id: lo reusa, no crea otro ---
    stripeCalls.customersCreate.length = 0; patchCalls.length = 0;
    res = await handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ coachId: 'coach-con-customer', tier: '6_15', currency: 'clp' }) });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(stripeCalls.customersCreate.length, 0, 'Si ya tenía stripe_customer_id, no debería crear otro customer');
    assert.strictEqual(stripeCalls.sessionsCreate[stripeCalls.sessionsCreate.length-1].customer, 'cus_existente', 'Debería usar el customer existente');

    // --- 3. Tier/currency inválidos -> 400 ---
    res = await handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ coachId: 'coach-con-customer', tier: 'inventado', currency: 'usd' }) });
    assert.strictEqual(res.statusCode, 400, 'Un tier inválido debería responder 400');

    // --- 4. Coach inexistente -> 404 ---
    res = await handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ coachId: 'no-existe', tier: '0_5', currency: 'usd' }) });
    assert.strictEqual(res.statusCode, 404, 'Un coach que no existe debería responder 404');
  });
  console.log('OK — create-checkout-session.js: crea/reusa el customer de Stripe, busca el precio correcto y devuelve la URL de pago.');
}

async function testCreatePortalSession(){
  process.env.STRIPE_SECRET_KEY = 'sk_fake';
  const fakeStripe = { billingPortal: { sessions: { create: async (p) => ({ url: 'https://billing.stripe.com/fake-portal', ...p }) } } };

  await withFakeStripe(fakeStripe, async () => {
    const handler = freshRequire('../netlify/functions/create-portal-session.js').handler;

    global.fetch = async (url) => {
      if(String(url).includes('con-suscripcion')) return { ok: true, json: async () => ([{ stripe_customer_id: 'cus_abc' }]) };
      return { ok: true, json: async () => ([{ stripe_customer_id: null }]) };
    };
    let res = await handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ coachId: 'coach-con-suscripcion' }) });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(JSON.parse(res.body).url, 'https://billing.stripe.com/fake-portal');

    res = await handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ coachId: 'coach-sin-suscripcion' }) });
    assert.strictEqual(res.statusCode, 404, 'Sin stripe_customer_id todavía, debería responder 404 (no 500)');
  });
  console.log('OK — create-portal-session.js: devuelve la URL del portal de Stripe, o 404 explicativo si el coach todavía no tiene suscripción.');
}

async function testStripeWebhook(){
  process.env.STRIPE_SECRET_KEY = 'sk_fake';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake';
  const patchCalls = [];
  global.fetch = async (url, opts) => {
    patchCalls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, json: async () => ([]) };
  };

  // constructEvent acá solo parsea el JSON que mandamos como "evento" — la
  // verificación REAL de firma es responsabilidad de la librería de Stripe,
  // no de nuestro código; lo que probamos es que SI falla, no seguimos.
  function fakeStripeFor(evento, { firmaInvalida } = {}){
    return { webhooks: { constructEvent: () => { if(firmaInvalida) throw new Error('firma no coincide'); return evento; } } };
  }

  // --- 1. Firma inválida -> 400, no toca profiles ---
  await withFakeStripe(fakeStripeFor(null, { firmaInvalida: true }), async () => {
    const handler = freshRequire('../netlify/functions/stripe-webhook.js').handler;
    patchCalls.length = 0;
    const res = await handler({ httpMethod: 'POST', headers: { 'stripe-signature': 'sig_lo-que-sea' }, body: '{}' });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(patchCalls.length, 0, 'Con firma inválida no debería tocar profiles');
  });

  // --- 2. checkout.session.completed -> activa la cuenta ---
  await withFakeStripe(fakeStripeFor({
    type: 'checkout.session.completed',
    data: { object: { customer: 'cus_1', subscription: 'sub_1', metadata: { coachId: 'coach-1', tier: '6_15', currency: 'usd' } } },
  }), async () => {
    const handler = freshRequire('../netlify/functions/stripe-webhook.js').handler;
    patchCalls.length = 0;
    const res = await handler({ httpMethod: 'POST', headers: { 'stripe-signature': 'sig' }, body: '{}' });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(patchCalls.length, 1);
    assert.ok(patchCalls[0].url.includes('coach-1'), 'Debería actualizar el profile del coach correcto (via metadata.coachId)');
    assert.deepStrictEqual(patchCalls[0].body, { stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', billing_status: 'active', billing_tier: '6_15', billing_currency: 'usd' });
  });

  // --- 3. customer.subscription.updated (past_due) -> sincroniza por stripe_customer_id ---
  await withFakeStripe(fakeStripeFor({
    type: 'customer.subscription.updated',
    data: { object: { customer: 'cus_2', status: 'past_due' } },
  }), async () => {
    const handler = freshRequire('../netlify/functions/stripe-webhook.js').handler;
    patchCalls.length = 0;
    await handler({ httpMethod: 'POST', headers: { 'stripe-signature': 'sig' }, body: '{}' });
    assert.strictEqual(patchCalls.length, 1);
    assert.ok(patchCalls[0].url.includes('stripe_customer_id=eq.cus_2'));
    assert.deepStrictEqual(patchCalls[0].body, { billing_status: 'past_due' });
  });

  // --- 4. customer.subscription.deleted -> 'canceled' ---
  await withFakeStripe(fakeStripeFor({
    type: 'customer.subscription.deleted',
    data: { object: { customer: 'cus_3', status: 'canceled' } },
  }), async () => {
    const handler = freshRequire('../netlify/functions/stripe-webhook.js').handler;
    patchCalls.length = 0;
    await handler({ httpMethod: 'POST', headers: { 'stripe-signature': 'sig' }, body: '{}' });
    assert.deepStrictEqual(patchCalls[0].body, { billing_status: 'canceled' });
  });

  // --- 5. invoice.payment_failed -> 'past_due' ---
  await withFakeStripe(fakeStripeFor({
    type: 'invoice.payment_failed',
    data: { object: { customer: 'cus_4' } },
  }), async () => {
    const handler = freshRequire('../netlify/functions/stripe-webhook.js').handler;
    patchCalls.length = 0;
    await handler({ httpMethod: 'POST', headers: { 'stripe-signature': 'sig' }, body: '{}' });
    assert.deepStrictEqual(patchCalls[0].body, { billing_status: 'past_due' });
  });

  console.log('OK — stripe-webhook.js: rechaza firmas inválidas sin tocar nada, y sincroniza billing_status en cada evento relevante.');
}

async function testBillingTierCheck(){
  delete process.env.STRIPE_SECRET_KEY; // caso 1 y 2 no necesitan Stripe para nada
  const patchCalls = [];

  function fetchRouter({ coaches, athleteCounts }){
    return async (url, opts) => {
      const u = String(url);
      if(opts && opts.method === 'PATCH'){ patchCalls.push({ url: u, body: JSON.parse(opts.body) }); return { ok: true, json: async () => ([]) }; }
      if(u.includes('role=eq.coach&billing_status=in.')) return { ok: true, json: async () => (coaches) };
      if(u.includes('role=eq.athlete')){
        const coachId = decodeURIComponent(u.match(/coach_id=eq\.([^&]+)/)[1]);
        const n = athleteCounts[coachId] || 0;
        return { ok: true, headers: { get: (h) => h === 'content-range' ? `0-${Math.max(n-1,0)}/${n}` : null }, json: async () => ([]) };
      }
      return { ok: true, json: async () => ([]) };
    };
  }

  // --- 1. Prueba vencida sin suscripción -> 'trial_expired' ---
  patchCalls.length = 0;
  global.fetch = fetchRouter({
    coaches: [{ id: 'coach-vencido', billing_status: 'trialing', billing_tier: null, billing_currency: null, coach_trial_ends_at: '2000-01-01', stripe_subscription_id: null }],
    athleteCounts: {},
  });
  let handler = freshRequire('../netlify/functions/billing-tier-check.js').handler;
  let res = await handler();
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(patchCalls.length, 1);
  assert.strictEqual(patchCalls[0].body.billing_status, 'trial_expired');

  // --- 2. Prueba todavía vigente -> no toca nada ---
  patchCalls.length = 0;
  global.fetch = fetchRouter({
    coaches: [{ id: 'coach-en-prueba', billing_status: 'trialing', billing_tier: null, billing_currency: null, coach_trial_ends_at: '2999-01-01', stripe_subscription_id: null }],
    athleteCounts: {},
  });
  handler = freshRequire('../netlify/functions/billing-tier-check.js').handler;
  await handler();
  assert.strictEqual(patchCalls.length, 0, 'Si la prueba todavía no vence, no debería tocar nada');

  // --- 3. Activo, cambió de tramo (6_15 -> 16_30) -> actualiza Stripe y guarda el tramo ---
  process.env.STRIPE_SECRET_KEY = 'sk_fake';
  const subUpdateCalls = [];
  const fakeStripe = {
    prices: { list: async (p) => ({ data: [{ id: `price_${p.lookup_keys[0]}` }] }) },
    subscriptions: {
      retrieve: async () => ({ items: { data: [{ id: 'si_actual' }] } }),
      update: async (subId, p) => { subUpdateCalls.push({ subId, p }); return {}; },
    },
  };
  patchCalls.length = 0;
  global.fetch = fetchRouter({
    coaches: [{ id: 'coach-crecio', billing_status: 'active', billing_tier: '6_15', billing_currency: 'usd', coach_trial_ends_at: null, stripe_subscription_id: 'sub_1' }],
    athleteCounts: { 'coach-crecio': 20 }, // 20 alumnos -> tramo real '16_30'
  });
  await withFakeStripe(fakeStripe, async () => {
    handler = freshRequire('../netlify/functions/billing-tier-check.js').handler;
    await handler();
  });
  assert.strictEqual(subUpdateCalls.length, 1, 'Debería actualizar la suscripción de Stripe al nuevo tramo');
  assert.strictEqual(subUpdateCalls[0].p.items[0].price, 'price_coach_16_30_usd');
  assert.ok(patchCalls.some(c => c.body.billing_tier === '16_30'), 'Debería guardar el nuevo tramo en profiles');

  // --- 4. Activo, el tramo NO cambió -> no llama a Stripe ---
  const subUpdateCalls2 = [];
  const fakeStripe2 = { subscriptions: { update: async (subId, p) => { subUpdateCalls2.push({ subId, p }); return {}; } } };
  patchCalls.length = 0;
  global.fetch = fetchRouter({
    coaches: [{ id: 'coach-estable', billing_status: 'active', billing_tier: '0_5', billing_currency: 'usd', coach_trial_ends_at: null, stripe_subscription_id: 'sub_2' }],
    athleteCounts: { 'coach-estable': 3 }, // 3 alumnos -> sigue siendo '0_5'
  });
  await withFakeStripe(fakeStripe2, async () => {
    handler = freshRequire('../netlify/functions/billing-tier-check.js').handler;
    await handler();
  });
  assert.strictEqual(subUpdateCalls2.length, 0, 'Si el tramo no cambió, no debería tocar la suscripción en Stripe');
  assert.strictEqual(patchCalls.length, 0, 'Si el tramo no cambió, no debería hacer ningún PATCH');

  console.log('OK — billing-tier-check.js: vence la prueba cuando corresponde, y mueve a un coach activo al tramo de Stripe que le toca según sus alumnos.');
}

async function main(){
  await testCreateCheckoutSession();
  await testCreatePortalSession();
  await testStripeWebhook();
  await testBillingTierCheck();
}

main().catch(e => { console.error(e); process.exit(1); });
