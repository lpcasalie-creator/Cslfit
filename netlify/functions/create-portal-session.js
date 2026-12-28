'use strict';
// Multi-coach: abre el Stripe Customer Portal (hosteado por Stripe, gratis
// — no hay que construir UI propia de "cambiar tarjeta"/"cancelar") para
// que un coach gestione su suscripción. Ver openBillingPortal() en
// index.html.
const Stripe = require('stripe');
const { restHeaders, SUPABASE_URL } = require('./utils/send-push');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Método no permitido' }) };
  }
  let payload;
  try { payload = JSON.parse(event.body || '{}'); } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Body inválido' }) };
  }
  const { coachId } = payload;
  if(!coachId) return { statusCode: 400, body: JSON.stringify({ error: 'Falta coachId' }) };
  if(!process.env.STRIPE_SECRET_KEY){
    return { statusCode: 500, body: JSON.stringify({ error: 'Stripe todavía no está configurado (falta STRIPE_SECRET_KEY)' }) };
  }
  const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

  try{
    const profRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(coachId)}&select=stripe_customer_id&role=eq.coach`, { headers: restHeaders() });
    const rows = await profRes.json().catch(() => []);
    const customerId = rows[0] && rows[0].stripe_customer_id;
    if(!customerId) return { statusCode: 404, body: JSON.stringify({ error: 'Este coach todavía no tiene una suscripción de Stripe' }) };

    const siteUrl = process.env.URL || (event.headers && event.headers.origin) || '';
    const session = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: `${siteUrl}/` });
    return { statusCode: 200, body: JSON.stringify({ url: session.url }) };
  }catch(e){
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
};
