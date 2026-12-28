'use strict';
// Multi-coach: recibe los eventos de Stripe y sincroniza billing_status en
// profiles. Verifica la firma con STRIPE_WEBHOOK_SECRET — nunca confiar en
// un body sin verificar, cualquiera podría mandar un POST acá fingiendo
// que un coach pagó.
const Stripe = require('stripe');
const { restHeaders, SUPABASE_URL } = require('./utils/send-push');

async function setBillingStatusByCustomer(customerId, fields){
  await fetch(`${SUPABASE_URL}/rest/v1/profiles?stripe_customer_id=eq.${encodeURIComponent(customerId)}`, {
    method: 'PATCH', headers: restHeaders(), body: JSON.stringify(fields),
  });
}

// Mismo mapeo en los dos sentidos: el estado real de la suscripción en
// Stripe manda sobre lo que tengamos guardado localmente.
function billingStatusFromStripeStatus(stripeStatus){
  if(stripeStatus === 'active' || stripeStatus === 'trialing') return 'active';
  if(stripeStatus === 'past_due' || stripeStatus === 'unpaid' || stripeStatus === 'incomplete') return 'past_due';
  if(stripeStatus === 'canceled' || stripeStatus === 'incomplete_expired') return 'canceled';
  return null; // estado de Stripe que no nos importa reflejar (ej. "paused")
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Método no permitido' }) };
  }
  if(!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET){
    return { statusCode: 500, body: JSON.stringify({ error: 'Stripe todavía no está configurado' }) };
  }
  const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
  const rawBody = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
  const sig = event.headers['stripe-signature'] || event.headers['Stripe-Signature'];

  let stripeEvent;
  try{
    stripeEvent = stripe.webhooks.constructEvent(rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET);
  }catch(e){
    return { statusCode: 400, body: JSON.stringify({ error: `Firma inválida: ${e.message}` }) };
  }

  try{
    const obj = stripeEvent.data.object;
    if(stripeEvent.type === 'checkout.session.completed'){
      const { coachId, tier, currency } = obj.metadata || {};
      if(coachId){
        await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(coachId)}`, {
          method: 'PATCH', headers: restHeaders(),
          body: JSON.stringify({
            stripe_customer_id: obj.customer,
            stripe_subscription_id: obj.subscription,
            billing_status: 'active',
            billing_tier: tier,
            billing_currency: currency,
          }),
        });
      }
    } else if(stripeEvent.type === 'customer.subscription.updated' || stripeEvent.type === 'customer.subscription.deleted'){
      const nuevoEstado = stripeEvent.type === 'customer.subscription.deleted' ? 'canceled' : billingStatusFromStripeStatus(obj.status);
      if(nuevoEstado) await setBillingStatusByCustomer(obj.customer, { billing_status: nuevoEstado });
    } else if(stripeEvent.type === 'invoice.payment_failed'){
      await setBillingStatusByCustomer(obj.customer, { billing_status: 'past_due' });
    }
    return { statusCode: 200, body: JSON.stringify({ received: true }) };
  }catch(e){
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
};
