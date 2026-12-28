'use strict';
// Multi-coach (cobro por suscripción, ver plan): arma una Stripe Checkout
// Session para que un coach se suscriba a un tramo, y devuelve la URL de
// pago para que el cliente redirija ahí (ver startCoachCheckout() en
// index.html). Los 8 Price objects (4 tramos x 2 monedas) ya existen en
// Stripe con un lookup_key propio (ej. "coach_0_5_usd") — paso manual de
// Luis en el dashboard, nunca hardcodeamos IDs de Stripe acá.
const Stripe = require('stripe');
const { restHeaders, SUPABASE_URL } = require('./utils/send-push');

const TIERS = ['0_5', '6_15', '16_30', '31_plus'];
const CURRENCIES = ['usd', 'clp'];

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Método no permitido' }) };
  }
  let payload;
  try { payload = JSON.parse(event.body || '{}'); } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Body inválido' }) };
  }
  const { coachId, tier, currency } = payload;
  if(!coachId || !TIERS.includes(tier) || !CURRENCIES.includes(currency)){
    return { statusCode: 400, body: JSON.stringify({ error: 'Faltan datos o son inválidos' }) };
  }
  if(!process.env.STRIPE_SECRET_KEY){
    return { statusCode: 500, body: JSON.stringify({ error: 'Stripe todavía no está configurado (falta STRIPE_SECRET_KEY)' }) };
  }
  const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

  try{
    const profRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(coachId)}&select=email,full_name,stripe_customer_id&role=eq.coach`, { headers: restHeaders() });
    const rows = await profRes.json().catch(() => []);
    const coach = rows[0];
    if(!coach) return { statusCode: 404, body: JSON.stringify({ error: 'No se encontró el coach' }) };

    let customerId = coach.stripe_customer_id;
    if(!customerId){
      const customer = await stripe.customers.create({ email: coach.email, name: coach.full_name || undefined, metadata: { coachId } });
      customerId = customer.id;
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(coachId)}`, {
        method: 'PATCH', headers: restHeaders(), body: JSON.stringify({ stripe_customer_id: customerId }),
      });
    }

    const lookupKey = `coach_${tier}_${currency}`;
    const prices = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
    const price = prices.data[0];
    if(!price) return { statusCode: 500, body: JSON.stringify({ error: `No existe un precio de Stripe con lookup_key "${lookupKey}"` }) };

    const siteUrl = process.env.URL || (event.headers && event.headers.origin) || '';
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: price.id, quantity: 1 }],
      success_url: `${siteUrl}/?billing=success`,
      cancel_url: `${siteUrl}/?billing=canceled`,
      metadata: { coachId, tier, currency },
    });

    return { statusCode: 200, body: JSON.stringify({ url: session.url }) };
  }catch(e){
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
};
