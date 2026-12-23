'use strict';
// Helper compartido por notify-message.js y push-digest.js — vive en una
// subcarpeta a propósito (Netlify solo expone como función HTTP los
// archivos directamente adentro de netlify/functions/, no los de
// subcarpetas) así que esto nunca queda accesible como endpoint propio.
// Usa la Service Role Key de Supabase (bypassa RLS) — por eso esto SOLO
// puede vivir del lado del servidor, nunca en index.html.
const webpush = require('web-push');

const SUPABASE_URL = 'https://cpjrmkrokowzbhajfjqf.supabase.co';

function restHeaders(){
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' };
}

function vapidReady(){
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
}

async function getSubscriptionsForUser(userId){
  const res = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=id,endpoint,p256dh,auth`, {
    headers: restHeaders(),
  });
  if(!res.ok) return [];
  return res.json();
}

async function deleteSubscription(id){
  await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE', headers: restHeaders(),
  }).catch(()=>{});
}

// Manda {title, body, url} a TODAS las suscripciones activas de un usuario.
// Nunca tira: sin las env vars de VAPID cargadas todavía (paso manual
// pendiente de Luis, ver el plan), se omite en silencio en vez de romper al
// que la llama — ni el envío de un mensaje ni la corrida del digest pueden
// depender de que esto exista.
async function sendPushToUser(userId, payload){
  if(!vapidReady()) return;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const subs = await getSubscriptionsForUser(userId);
  await Promise.all(subs.map(async (s) => {
    try{
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload)
      );
    }catch(e){
      // 404/410: el navegador invalidó esta suscripción (desinstaló la PWA,
      // borró datos del sitio, etc.) — se limpia sola, no es un error real.
      if(e && (e.statusCode === 404 || e.statusCode === 410)) await deleteSubscription(s.id);
    }
  }));
}

module.exports = { sendPushToUser, restHeaders, SUPABASE_URL };
