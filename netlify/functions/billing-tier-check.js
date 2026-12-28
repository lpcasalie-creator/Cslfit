'use strict';
// Scheduled Function (ver netlify.toml) — corre 1 vez al día, mismo patrón
// que push-digest.js. Para cada coach en prueba o activo: cuenta sus
// alumnos y recalcula el tramo que le corresponde.
// - En prueba y ya pasó coach_trial_ends_at sin que se haya suscrito ->
//   'trial_expired' (bloquea la app hasta que elija un plan).
// - Activo y el tramo cambió -> actualiza el Price de la suscripción en
//   Stripe (Stripe prorratea solo) y el billing_tier guardado localmente.
const Stripe = require('stripe');
const { restHeaders, SUPABASE_URL } = require('./utils/send-push');

function todayStr(){
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function tierForAthleteCount(n){
  if(n <= 5) return '0_5';
  if(n <= 15) return '6_15';
  if(n <= 30) return '16_30';
  return '31_plus';
}

async function countActiveAthletes(coachId){
  // Netlify Functions no corre en el navegador: Prefer:"count=exact" devuelve
  // el total en el header Content-Range sin tener que traer todas las filas.
  const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles?coach_id=eq.${encodeURIComponent(coachId)}&role=eq.athlete&select=id`, {
    headers: { ...restHeaders(), Prefer: 'count=exact' },
  });
  const range = res.headers.get('content-range'); // ej. "0-4/5"
  if(range && range.includes('/')) return parseInt(range.split('/')[1], 10) || 0;
  const rows = await res.json().catch(() => []);
  return rows.length;
}

exports.handler = async () => {
  const stripe = process.env.STRIPE_SECRET_KEY ? Stripe(process.env.STRIPE_SECRET_KEY) : null;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles?role=eq.coach&billing_status=in.(trialing,active)&select=id,billing_status,billing_tier,billing_currency,coach_trial_ends_at,stripe_subscription_id`, { headers: restHeaders() });
  const coaches = await res.json().catch(() => []);
  let actualizados = 0;

  for(const coach of coaches){
    const cantidadAlumnos = await countActiveAthletes(coach.id);
    const tramoReal = tierForAthleteCount(cantidadAlumnos);

    if(coach.billing_status === 'trialing'){
      if(coach.coach_trial_ends_at && coach.coach_trial_ends_at < todayStr() && !coach.stripe_subscription_id){
        await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(coach.id)}`, {
          method: 'PATCH', headers: restHeaders(), body: JSON.stringify({ billing_status: 'trial_expired' }),
        });
        actualizados++;
      }
      continue;
    }

    // billing_status === 'active' a partir de acá.
    if(tramoReal === coach.billing_tier) continue;
    if(!stripe || !coach.stripe_subscription_id || !coach.billing_currency) continue; // nada que actualizar en Stripe sin estos datos

    try{
      const lookupKey = `coach_${tramoReal}_${coach.billing_currency}`;
      const prices = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
      const nuevoPrecio = prices.data[0];
      if(!nuevoPrecio) continue;

      const subscription = await stripe.subscriptions.retrieve(coach.stripe_subscription_id);
      const itemId = subscription.items.data[0].id;
      await stripe.subscriptions.update(coach.stripe_subscription_id, {
        items: [{ id: itemId, price: nuevoPrecio.id }],
        proration_behavior: 'create_prorations',
      });
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(coach.id)}`, {
        method: 'PATCH', headers: restHeaders(), body: JSON.stringify({ billing_tier: tramoReal }),
      });
      actualizados++;
    }catch(e){
      console.warn(`No se pudo actualizar el tramo de Stripe para el coach ${coach.id}:`, e.message);
    }
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, actualizados }) };
};
