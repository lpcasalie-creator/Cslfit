'use strict';
// Notificaciones push reales (pedido: "llevar la experiencia del alumno al
// siguiente nivel" — ver plan en vectorized-toasting-cupcake.md). Hoy pago/
// inactividad/prueba/mensaje nuevo son solo tarjetas DENTRO de la app — si
// el alumno no abre la app, no se entera. Este test cubre la lógica de
// SERVIDOR (las 2 Netlify Functions nuevas), mockeando Supabase (fetch) y
// reemplazando utils/send-push.js por un espía — nunca intenta mandar un
// push real ni toca la librería web-push de verdad. Confirmar que un push
// llega de verdad a un celular queda para el paso manual de Luis descrito
// en el plan (activar notificaciones + probar con un mensaje real), no se
// puede probar desde este sandbox.
//
// Cubre:
// 1. notify-message.js: si escribe el ALUMNO, se avisa a su coach (vía
//    coach_id); si escribe el coach, se avisa al alumno del hilo.
// 2. notify-message.js: alumno sin coach_id vinculado — no explota, se
//    omite en silencio.
// 3. notify-message.js: faltan datos en el body — 400, sin tocar nada.
// 4. push-digest.js: manda el aviso de pago/inactividad/prueba/prueba del
//    Generador cuando corresponde, y NO lo repite si ya se avisó hace
//    menos de 7 días (push_notified_log) — igual que pidió Luis.

const assert = require('assert');
const path = require('path');
const Module = require('module');

const SEND_PUSH_PATH = require.resolve('../netlify/functions/utils/send-push.js');

function withFakeSendPush(fakeExports, fn){
  const prev = require.cache[SEND_PUSH_PATH];
  require.cache[SEND_PUSH_PATH] = {
    id: SEND_PUSH_PATH, filename: SEND_PUSH_PATH, loaded: true,
    exports: fakeExports, paths: Module._nodeModulePaths(path.dirname(SEND_PUSH_PATH)),
  };
  try { return fn(); } finally {
    if(prev) require.cache[SEND_PUSH_PATH] = prev; else delete require.cache[SEND_PUSH_PATH];
  }
}

function freshRequire(modPath){
  const resolved = require.resolve(modPath);
  delete require.cache[resolved];
  return require(resolved);
}

async function testNotifyMessage(){
  const calls = [];
  const fakeSendPush = {
    sendPushToUser: async (userId, payload) => { calls.push({ userId, payload }); },
    restHeaders: () => ({ apikey: 'x', Authorization: 'Bearer x', 'content-type': 'application/json' }),
    SUPABASE_URL: 'https://fake.supabase.co',
  };

  const prevFetch = global.fetch;
  global.fetch = async (url) => {
    if(String(url).includes('/profiles?')){
      return { ok: true, json: async () => ([{ coach_id: 'coach-1', full_name: 'Ricardo', email: 'ricardo@test.com' }]) };
    }
    return { ok: true, json: async () => ([]) };
  };

  try{
    await withFakeSendPush(fakeSendPush, async () => {
      const handler = freshRequire('../netlify/functions/notify-message.js').handler;

      // --- 1. Escribe el alumno -> avisa al coach ---
      calls.length = 0;
      let res = await handler({ httpMethod: 'POST', body: JSON.stringify({ athleteId: 'athlete-1', senderId: 'athlete-1', body: 'Hola coach!' }) });
      assert.strictEqual(res.statusCode, 200, 'Debería responder 200');
      assert.strictEqual(calls.length, 1, 'Debería mandar exactamente un push');
      assert.strictEqual(calls[0].userId, 'coach-1', 'Si escribe el alumno, el push debería ir al coach');
      assert.ok(/Ricardo/.test(calls[0].payload.title), `El título debería incluir el nombre del alumno, salió: "${calls[0].payload.title}"`);

      // --- 2. Escribe el coach (senderId !== athleteId) -> avisa al alumno ---
      calls.length = 0;
      res = await handler({ httpMethod: 'POST', body: JSON.stringify({ athleteId: 'athlete-1', senderId: 'coach-1', body: 'Hola!' }) });
      assert.strictEqual(calls.length, 1, 'Debería mandar exactamente un push');
      assert.strictEqual(calls[0].userId, 'athlete-1', 'Si escribe el coach, el push debería ir al alumno del hilo');
      assert.ok(/coach/i.test(calls[0].payload.title), `El título debería avisar que escribió el coach, salió: "${calls[0].payload.title}"`);

      // --- 3. Faltan datos -> 400, sin mandar nada ---
      calls.length = 0;
      res = await handler({ httpMethod: 'POST', body: JSON.stringify({ athleteId: 'athlete-1' }) });
      assert.strictEqual(res.statusCode, 400, 'Sin senderId/body debería responder 400');
      assert.strictEqual(calls.length, 0, 'No debería intentar mandar nada con datos incompletos');
    });

    // --- 2b. Alumno sin coach_id vinculado -> se omite en silencio, no explota ---
    global.fetch = async (url) => {
      if(String(url).includes('/profiles?')) return { ok: true, json: async () => ([{ coach_id: null }]) };
      return { ok: true, json: async () => ([]) };
    };
    await withFakeSendPush(fakeSendPush, async () => {
      const handler = freshRequire('../netlify/functions/notify-message.js').handler;
      calls.length = 0;
      const res = await handler({ httpMethod: 'POST', body: JSON.stringify({ athleteId: 'athlete-2', senderId: 'athlete-2', body: 'Hola?' }) });
      assert.strictEqual(res.statusCode, 200, 'Sin coach vinculado no debería ser un error');
      assert.strictEqual(calls.length, 0, 'Sin coach vinculado no debería mandar ningún push');
    });
  } finally {
    global.fetch = prevFetch;
  }
  console.log('OK — notify-message: avisa al coach si escribe el alumno, al alumno si escribe el coach, y no explota sin coach vinculado.');
}

async function testPushDigest(){
  const calls = [];
  const marcados = [];
  const fakeSendPush = {
    sendPushToUser: async (userId, payload) => { calls.push({ userId, payload }); },
    restHeaders: () => ({ apikey: 'x', Authorization: 'Bearer x', 'content-type': 'application/json' }),
    SUPABASE_URL: 'https://fake.supabase.co',
  };

  const hoy = new Date();
  const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const hace10dias = new Date(hoy); hace10dias.setDate(hace10dias.getDate() - 10);
  const vencidoHaceDias = (dias) => { const d = new Date(hoy); d.setDate(d.getDate() - dias); return fmtDate(d); };

  const atletas = [
    // a1: trial general vence en 1 día -> debería avisar.
    { id: 'a1', plan: 'coached', trial_ends_at: fmtDate(new Date(hoy.getTime() + 86400000)), last_payment_date: null, coach_id: 'coach-1', tracking_trial_ends_at: null },
    // a2: pago vencido hace mucho (last_payment_date + 30 > hoy hace rato) -> debería avisar.
    { id: 'a2', plan: 'coached', trial_ends_at: null, last_payment_date: vencidoHaceDias(50), coach_id: 'coach-1', tracking_trial_ends_at: null },
    // a3: ya fue avisado de "inactive" hace 2 días -> NO debería repetir.
    { id: 'a3', plan: 'coached', trial_ends_at: null, last_payment_date: null, coach_id: 'coach-1', tracking_trial_ends_at: null },
    // a4: prueba del Generador vence hoy, "Solo seguimiento" -> debería avisar.
    { id: 'a4', plan: 'tracking', trial_ends_at: null, last_payment_date: null, coach_id: 'coach-1', tracking_trial_ends_at: fmtDate(hoy) },
  ];
  const notifiedLog = {
    'a3:inactive': fmtDate(new Date(hoy.getTime() - 2*86400000)), // hace 2 días -> todavía dentro de la ventana de 7 días
  };

  global.fetch = async (url, opts) => {
    const u = String(url);
    if(u.includes('/profiles?')){
      return { ok: true, json: async () => atletas };
    }
    if(u.includes('/push_notified_log?') && (!opts || opts.method !== 'POST')){
      const m = u.match(/user_id=eq\.([^&]+)&kind=eq\.([^&]+)/);
      const key = `${decodeURIComponent(m[1])}:${m[2]}`;
      const notified_on = notifiedLog[key];
      return { ok: true, json: async () => (notified_on ? [{ notified_on }] : []) };
    }
    if(u.includes('/push_notified_log') && opts && opts.method === 'POST'){
      const body = JSON.parse(opts.body);
      marcados.push(body);
      return { ok: true, json: async () => ([body]) };
    }
    // Tablas de actividad (body_entries/skills_entries/scores/wod_notes/hyrox_results):
    // a3 tiene actividad reciente de sobra (no debería entrar ni a evaluarse
    // por inactividad real — ya está cubierto por el "ya avisado" de todos modos).
    if(u.includes('/scores?') && u.includes('a3')){
      return { ok: true, json: async () => ([{ created_at: hace10dias.toISOString() }]) };
    }
    return { ok: true, json: async () => ([]) };
  };

  const prevFetch = global.fetch;
  try{
    const result = await withFakeSendPush(fakeSendPush, async () => {
      const handler = freshRequire('../netlify/functions/push-digest.js').handler;
      return handler();
    });
    const body = JSON.parse(result.body);
    assert.strictEqual(body.ok, true, 'El digest debería responder ok');

    const porUsuario = {};
    calls.forEach(c => { (porUsuario[c.userId] = porUsuario[c.userId] || []).push(c.payload); });

    assert.ok(porUsuario['a1'], 'a1 (trial general por vencer) debería recibir un push');
    assert.ok(/prueba/i.test(porUsuario['a1'][0].title), `El push de a1 debería ser sobre la prueba, salió: "${porUsuario['a1'][0].title}"`);

    assert.ok(porUsuario['a2'], 'a2 (pago vencido) debería recibir un push');
    assert.ok(/plan/i.test(porUsuario['a2'][0].title), `El push de a2 debería ser sobre el pago/plan, salió: "${porUsuario['a2'][0].title}"`);

    assert.ok(!porUsuario['a3'], 'a3 ya fue avisado de inactividad hace 2 días — NO debería repetirse dentro de los 7 días');

    assert.ok(porUsuario['a4'], 'a4 (prueba del Generador por vencer, "Solo seguimiento") debería recibir un push');
    assert.ok(/[Gg]enerador/.test(porUsuario['a4'][0].title), `El push de a4 debería mencionar el Generador, salió: "${porUsuario['a4'][0].title}"`);

    assert.ok(marcados.some(m => m.user_id === 'a1' && m.kind === 'trial'), 'Debería marcar a a1 como avisado (kind trial) en push_notified_log');
    assert.ok(marcados.some(m => m.user_id === 'a4' && m.kind === 'gen_trial'), 'Debería marcar a a4 como avisado (kind gen_trial) en push_notified_log');
  } finally {
    global.fetch = prevFetch;
  }
  console.log('OK — push-digest: avisa pago/prueba/prueba-del-generador cuando corresponde, y no repite un aviso ya mandado hace menos de 7 días.');
}

async function main(){
  await testNotifyMessage();
  await testPushDigest();
}

main().catch(e => { console.error(e); process.exit(1); });
