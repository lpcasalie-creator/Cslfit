'use strict';
// Sexta de la tercera tanda (segunda ronda de research). TrainingPeaks
// destaca alertar cuando el volumen de entrenamiento sube demasiado rápido
// (riesgo de lesión por progresión agresiva) — acá "volumen" es días con
// actividad por semana (mismas 5 tablas/definición de "actividad" que ya
// usa getLastActivityMap), ya que CSL-Fit no trackea duración/intensidad
// estructurada por sesión. Se integra en la MISMA tarjeta de alertas de
// readiness que ya usa el coach en Mis Alumnos, no una tarjeta aparte.
// Solo compara semanas YA CERRADAS (la semana en curso se excluye, mismo
// criterio que _computeWeekStreak). Cubre:
//
// 1. Un salto grande en la semana cerrada más reciente vs. el promedio de
//    las 4 anteriores dispara la alerta, con el detalle de días.
// 2. Un volumen estable (sin salto) no dispara nada.
// 3. Menos de 5 semanas de historial no dispara nada (no hay base real
//    contra la cual comparar).
// 4. Se combina con una alerta de readiness existente del mismo alumno
//    (ambas razones aparecen juntas).
// 5. Un alumno SIN ningún check-in de readiness, pero con ramp rate,
//    igual aparece en la lista.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8210;

const todayDow = (new Date().getDay()+6)%7; // 0=lunes
function dateStrDaysAgo(n){
  const d = new Date(); d.setDate(d.getDate()-n);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
// weeksAgo=1 es la última semana YA CERRADA; dayOffset 0=lunes..6=domingo de esa semana
function dateInClosedWeek(weeksAgo, dayOffset){
  return dateStrDaysAgo(todayDow + weeksAgo*7 - dayOffset);
}
function scoresForWeeks(userId, countsByWeeksAgo){
  const rows = [];
  Object.entries(countsByWeeksAgo).forEach(([weeksAgo, count])=>{
    for(let i=0;i<count;i++) rows.push({ user_id: userId, created_at: dateInClosedWeek(Number(weeksAgo), i)+'T12:00:00Z' });
  });
  return rows;
}

function buildMockFn(readinessRows, scoreRows){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, in(){ return api; }, gte(){ return api; }, order(){ return api; },
      then(resolve){
        if(table === 'readiness_checkins') return resolve({ data: readinessRows||[], error: null });
        if(table === 'scores') return resolve({ data: scoreRows||[], error: null });
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

async function renderWith(page, readinessRows, scoreRows, athletes){
  return page.evaluate(async ({ readinessRows, scoreRows, athletes }) => {
    sb = window.__buildMock(readinessRows, scoreRows);
    await renderReadinessAlerts(athletes.map(a=>a.id), athletes);
    const card = document.getElementById('readinessAlertsCard');
    return {
      display: getComputedStyle(card).display,
      html: document.getElementById('readinessAlertsList').innerHTML,
    };
  }, { readinessRows, scoreRows, athletes });
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });

    const athletes = [{ id:'a1', full_name:'Daniel' }];

    // --- 1. Salto grande: 1,2,1,1 días en las 4 semanas previas (avg 1.25), 6 días la última cerrada ---
    const scores1 = scoresForWeeks('a1', { 5:1, 4:2, 3:1, 2:1, 1:6 });
    const r1 = await renderWith(page, [], scores1, athletes);
    assert.strictEqual(r1.display, 'block', 'caso 1: debería mostrar la tarjeta de alertas');
    assert.ok(r1.html.includes('subió el ritmo rápido'), `caso 1: debería incluir la razón de ramp rate, salió: ${r1.html}`);
    assert.ok(r1.html.includes('6d'), `caso 1: debería mencionar los 6 días de la semana pasada, salió: ${r1.html}`);

    // --- 2. Volumen estable: 2 días cada semana, sin salto ---
    const scores2 = scoresForWeeks('a1', { 5:2, 4:2, 3:2, 2:2, 1:2 });
    const r2 = await renderWith(page, [], scores2, athletes);
    assert.strictEqual(r2.display, 'none', 'caso 2: volumen estable no debería disparar ninguna alerta');

    // --- 3. Menos de 5 semanas de historial: sin alerta aunque la última semana sea alta ---
    const scores3 = scoresForWeeks('a1', { 3:1, 2:1, 1:6 }); // solo 3 semanas con datos
    const r3 = await renderWith(page, [], scores3, athletes);
    assert.strictEqual(r3.display, 'none', 'caso 3: menos de 5 semanas de historial no debería disparar alerta de ramp rate');

    // --- 4. Se combina con una alerta de readiness existente ---
    const readiness4 = [{ user_id:'a1', checkin_date: dateStrDaysAgo(0), sleep_quality:1, fatigue:1, joint_discomfort:false }];
    const r4 = await renderWith(page, readiness4, scores1, athletes);
    assert.ok(r4.html.includes('readiness baja hoy'), `caso 4: debería mantener la razón de readiness, salió: ${r4.html}`);
    assert.ok(r4.html.includes('subió el ritmo rápido'), `caso 4: debería sumar la razón de ramp rate, salió: ${r4.html}`);
    const danielCount = (r4.html.match(/Daniel/g)||[]).length;
    assert.strictEqual(danielCount, 1, `caso 4: Daniel debería aparecer una sola vez (razones combinadas, no 2 filas), salió ${danielCount} veces`);

    // --- 5. Solo ramp rate, sin ningún check-in de readiness ---
    const r5 = await renderWith(page, [], scores1, athletes);
    assert.strictEqual(r5.display, 'block', 'caso 5: ramp rate solo (sin readiness) debería igual mostrar la alerta');
    assert.ok(r5.html.includes('Daniel') && r5.html.includes('subió el ritmo rápido'), `caso 5: debería aparecer Daniel con la razón de ramp rate, salió: ${r5.html}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — ramp-rate-alert: un salto de volumen semanal dispara la alerta en la tarjeta de readiness del coach, se combina con razones existentes, exige 5 semanas de historial, e ignora semanas estables.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
