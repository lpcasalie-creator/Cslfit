'use strict';
// Dispara un push cuando se manda un mensaje por el chat (ver
// _notifyNewMessage() en index.html, llamado desde sendMessage()). Si el
// que escribe es el alumno, se avisa a SU coach; si no, se avisa al alumno
// del hilo — mismo criterio que sendMessage() usa para decidir athleteId.
const { sendPushToUser, restHeaders, SUPABASE_URL } = require('./utils/send-push');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ ok: false, error: 'Método no permitido' }) };
  }
  let payload;
  try { payload = JSON.parse(event.body || '{}'); } catch {
    return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Body inválido' }) };
  }
  const { athleteId, senderId, body } = payload;
  if(!athleteId || !senderId || typeof body !== 'string'){
    return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Faltan datos' }) };
  }
  try{
    const athleteIsSender = senderId === athleteId;
    const textoCorto = body.length > 180 ? body.slice(0, 177) + '...' : body;
    if(athleteIsSender){
      const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(athleteId)}&select=coach_id,full_name,email`, { headers: restHeaders() });
      const rows = await res.json().catch(() => []);
      const coachId = rows[0] && rows[0].coach_id;
      if(!coachId) return { statusCode: 200, body: JSON.stringify({ ok: true, skipped: 'sin coach vinculado' }) };
      const nombre = (rows[0].full_name || rows[0].email || 'Un alumno');
      await sendPushToUser(coachId, { title: `${nombre} te escribió`, body: textoCorto, url: './index.html' });
    } else {
      await sendPushToUser(athleteId, { title: 'Tu coach te escribió', body: textoCorto, url: './index.html' });
    }
    return { statusCode: 200, body: JSON.stringify({ ok: true }) };
  }catch(e){
    return { statusCode: 500, body: JSON.stringify({ ok: false, error: e.message }) };
  }
};
