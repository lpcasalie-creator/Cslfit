'use strict';
// Scheduled Function (ver netlify.toml) — corre 1 vez al día. Reevalúa, del
// lado del servidor, los mismos 4 criterios que index.html ya usa para las
// tarjetas de Home (homeTrialCard/homePaymentCard/homeInactiveCard, y el
// aviso nuevo del Generador — ver onLoggedIn() y _generatorTrialActive()) y
// manda un push para los que apliquen. Nunca machaca todos los días: por
// pedido de Luis, cada tipo de aviso se manda una vez y recién se repite a
// la semana si la situación sigue sin resolverse (ver push_notified_log).
const { sendPushToUser, restHeaders, SUPABASE_URL } = require('./utils/send-push');

function todayStr(){
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Mismo cálculo que daysUntil() en index.html (medianoche local, no hora actual).
function daysUntil(dateStr){
  const hoy = new Date(todayStr() + 'T00:00:00');
  const target = new Date(dateStr + 'T00:00:00');
  return Math.round((target - hoy) / 86400000);
}

async function yaAvisadoRecientemente(userId, kind){
  const res = await fetch(`${SUPABASE_URL}/rest/v1/push_notified_log?user_id=eq.${encodeURIComponent(userId)}&kind=eq.${kind}&select=notified_on`, { headers: restHeaders() });
  const rows = await res.json().catch(() => []);
  if(!rows.length) return false;
  return -daysUntil(rows[0].notified_on) < 7; // días transcurridos desde el último aviso
}
async function marcarAvisado(userId, kind){
  await fetch(`${SUPABASE_URL}/rest/v1/push_notified_log?on_conflict=user_id,kind`, {
    method: 'POST',
    headers: { ...restHeaders(), Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ user_id: userId, kind, notified_on: todayStr() }),
  }).catch(() => {});
}

// Mismas 5 tablas y mismos campos que getLastActivityMap() en index.html
// (Mis Alumnos) — una sola fuente de verdad sobre qué cuenta como "actividad".
const ACTIVIDAD_TABLAS = [
  { t: 'body_entries', campo: 'created_at' },
  { t: 'skills_entries', campo: 'created_at' },
  { t: 'scores', campo: 'created_at' },
  { t: 'wod_notes', campo: 'updated_at' },
  { t: 'hyrox_results', campo: 'created_at' },
];
async function getLastActivity(userId){
  let masReciente = null;
  for(const { t, campo } of ACTIVIDAD_TABLAS){
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${t}?user_id=eq.${encodeURIComponent(userId)}&select=${campo}&order=${campo}.desc&limit=1`, { headers: restHeaders() });
    const rows = await res.json().catch(() => []);
    if(rows.length){
      const fecha = new Date(rows[0][campo]);
      if(!masReciente || fecha > masReciente) masReciente = fecha;
    }
  }
  return masReciente;
}

exports.handler = async () => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles?role=eq.athlete&select=id,plan,trial_ends_at,last_payment_date,coach_id,tracking_trial_ends_at`, { headers: restHeaders() });
  const atletas = await res.json().catch(() => []);
  let enviados = 0;

  for(const a of atletas){
    // 1. Prueba general de venta (trial_ends_at) — igual que homeTrialCard.
    if(a.trial_ends_at && daysUntil(a.trial_ends_at) <= 2 && !(await yaAvisadoRecientemente(a.id, 'trial'))){
      await sendPushToUser(a.id, { title: 'Tu prueba está por terminar', body: '¿Seguimos? Avísale a tu coach para no perder tu seguimiento.', url: './index.html' });
      await marcarAvisado(a.id, 'trial');
      enviados++;
    }

    // 2. Pago (last_payment_date + 30 días) — igual que homePaymentCard.
    if(a.coach_id && a.last_payment_date){
      const vencimiento = new Date(a.last_payment_date + 'T00:00:00');
      vencimiento.setDate(vencimiento.getDate() + 30);
      const vencStr = `${vencimiento.getFullYear()}-${String(vencimiento.getMonth() + 1).padStart(2, '0')}-${String(vencimiento.getDate()).padStart(2, '0')}`;
      if(daysUntil(vencStr) <= 14 && !(await yaAvisadoRecientemente(a.id, 'payment'))){
        await sendPushToUser(a.id, { title: 'Tu plan está por vencer', body: '¿Seguimos? Avísale a tu coach para coordinar tu próximo pago.', url: './index.html' });
        await marcarAvisado(a.id, 'payment');
        enviados++;
      }
    }

    // 3. Inactividad (>7 días) — igual que homeInactiveCard.
    const ultimaActividad = await getLastActivity(a.id);
    if(ultimaActividad){
      const diasInactivo = Math.floor((new Date() - ultimaActividad) / 86400000);
      if(diasInactivo > 7 && !(await yaAvisadoRecientemente(a.id, 'inactive'))){
        await sendPushToUser(a.id, { title: `Hace ${diasInactivo} días que no registras actividad`, body: '¿Todo bien? Avísale a tu coach si necesitas ajustar algo.', url: './index.html' });
        await marcarAvisado(a.id, 'inactive');
        enviados++;
      }
    }

    // 4. Prueba del Generador (tracking_trial_ends_at) — igual que el aviso
    // nuevo de "Solo seguimiento" (ver _generatorTrialActive en index.html).
    if(a.plan !== 'coached' && a.tracking_trial_ends_at && daysUntil(a.tracking_trial_ends_at) <= 2 && !(await yaAvisadoRecientemente(a.id, 'gen_trial'))){
      await sendPushToUser(a.id, { title: 'Tu prueba del Generador está por terminar', body: 'Pídele a tu coach que te pase a "Con programación", o seguí usando Entrenamiento de Vacaciones.', url: './index.html' });
      await marcarAvisado(a.id, 'gen_trial');
      enviados++;
    }
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, enviados }) };
};
