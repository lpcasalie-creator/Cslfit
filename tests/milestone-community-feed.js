'use strict';
// Cuarta de la tercera tanda (segunda ronda de research). Wodify destaca un
// feed de hitos del grupo que no se limita a PRs de peso — "10 semanas
// seguidas" también cuenta como logro visible para el equipo. Reusa
// activity_feed TAL CUAL ya existía (mismo criterio que saveRM/saveScore/
// saveHyroxResult vía _postToCommunityFeed) — sin tabla ni columna nueva,
// solo 2 "kind" nuevos: 'streak' y 'weekstreak'. Cubre:
//
// 1. Un hito de racha diaria postea al feed con kind 'streak' y el
//    resumen correcto.
// 2. Un hito de racha semanal postea con kind 'weekstreak'.
// 3. Sin coach_id vinculado (standalone), no intenta postear nada — mismo
//    guard que ya usan los otros 3 llamadores.
// 4. Un valor que NO es un hito no postea nada (ni celebra ni publica).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8208;

function buildMockFn(){
  const posted = [];
  window.__posted = posted;
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ if(table==='activity_feed') posted.push(row); return { data: [{ id:'mock', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){ resolve({ data: [], error: null }); },
    };
    return api;
  }
  return { from: (t) => chain(t) };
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

    // --- 1. Hito de racha diaria postea al feed ---
    const caso1 = await page.evaluate(async () => {
      localStorage.clear();
      sb = window.__buildMock();
      currentUser = { id: 'a1', email: 'a1@test.com' };
      currentProfile = { full_name: 'Daniel', coach_id: 'coach-1' };
      _checkStreakMilestone(7);
      await new Promise(r=>setTimeout(r, 50)); // el post es fire-and-forget
      return window.__posted;
    });
    assert.strictEqual(caso1.length, 1, 'caso 1: un hito de racha diaria debería postear 1 vez al feed');
    assert.strictEqual(caso1[0].kind, 'streak', `caso 1: el kind debería ser 'streak', salió: ${caso1[0].kind}`);
    assert.ok(caso1[0].summary.includes('7'), `caso 1: el resumen debería mencionar el número, salió: ${caso1[0].summary}`);
    assert.strictEqual(caso1[0].athlete_name, 'Daniel');

    // --- 2. Hito de racha semanal postea con su propio kind ---
    const caso2 = await page.evaluate(async () => {
      sb = window.__buildMock();
      currentUser = { id: 'a1', email: 'a1@test.com' };
      currentProfile = { full_name: 'Daniel', coach_id: 'coach-1' };
      _checkWeekStreakMilestone(4);
      await new Promise(r=>setTimeout(r, 50));
      return window.__posted;
    });
    assert.strictEqual(caso2.length, 1, 'caso 2: un hito de racha semanal debería postear 1 vez al feed');
    assert.strictEqual(caso2[0].kind, 'weekstreak', `caso 2: el kind debería ser 'weekstreak', salió: ${caso2[0].kind}`);

    // --- 3. Sin coach_id: no postea nada ---
    const caso3 = await page.evaluate(async () => {
      localStorage.clear();
      sb = window.__buildMock();
      currentUser = { id: 'a1', email: 'a1@test.com' };
      currentProfile = { full_name: 'Daniel', coach_id: null };
      _checkStreakMilestone(30);
      await new Promise(r=>setTimeout(r, 50));
      return window.__posted;
    });
    assert.strictEqual(caso3.length, 0, 'caso 3: sin coach_id vinculado no debería intentar postear nada');

    // --- 4. Un valor que no es hito no postea nada ---
    const caso4 = await page.evaluate(async () => {
      localStorage.clear();
      sb = window.__buildMock();
      currentUser = { id: 'a1', email: 'a1@test.com' };
      currentProfile = { full_name: 'Daniel', coach_id: 'coach-1' };
      _checkStreakMilestone(5); // no está en STREAK_DAY_MILESTONES
      await new Promise(r=>setTimeout(r, 50));
      return window.__posted;
    });
    assert.strictEqual(caso4.length, 0, 'caso 4: un valor que no es hito no debería postear nada al feed');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — milestone-community-feed: hitos de constancia (racha diaria y semanal) se publican en el feed del grupo con su propio kind, reusando activity_feed sin tabla nueva, respetando el guard de coach_id ya existente.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
