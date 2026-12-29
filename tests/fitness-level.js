'use strict';
// Pedido de Luis ("buscar mejoras comparándonos con otras apps... visual,
// eficiente y práctica"). Segunda de la segunda tanda. El research sobre
// BTWB destaca un "Fitness Level" (0-100) que resume el progreso del
// alumno en un solo número. En vez de inventar una fórmula propia que
// combine kg/segundos/reps sin datos de calibración externos, se calcula
// como el PERCENTIL PROMEDIO del alumno contra sus compañeros del mismo
// coach, en los movimientos/WODs que comparten — mismo dato y criterio
// que ya usa loadRanking() ("Ranking del grupo", coach-only), acá
// agregado en un solo número y mostrado al propio alumno. Cubre:
//
// 1. Calcula bien el percentil promedio contra compañeros reales.
// 2. Un alumno sin coach vinculado no tiene con quién compararse: oculto.
// 3. Un alumno con un solo compañero en un solo movimiento no entrenado
//    en rounds_reps: percentil 0 o 100 (no promedio "raro") — caso simple.
// 4. Movimientos tipo rounds_reps no se cuentan (mismo criterio que el
//    Ranking del grupo: no son comparables de forma justa).
// 5. Invisible para un coach.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8203;

function buildMockFn(profiles, scores){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: profiles, error: null });
        if(table === 'scores') return resolve({ data: scores, error: null });
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

function mkAthlete(id){ return { id, role:'athlete', coach_id:'coach-1' }; }
function mkScore(userId, name, result, scoreType, daysAgo){
  const d = new Date(); d.setDate(d.getDate() - (daysAgo||0));
  return { user_id: userId, name, result, score_type: scoreType, created_at: d.toISOString() };
}

async function callFitnessLevel(page, profiles, scores, userId, coachId){
  return page.evaluate(async ({ profiles, scores, userId, coachId }) => {
    sb = window.__buildMock(profiles, scores);
    return await _getFitnessLevel(userId, coachId);
  }, { profiles, scores, userId, coachId });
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

    // --- Caso 1: 3 compañeros, "a1" es el mejor en Fran (3 tiempos) ---
    const profiles3 = [mkAthlete('a1'), mkAthlete('a2'), mkAthlete('a3')];
    const scoresFran = [
      mkScore('a1', 'Fran', '3:00', 'time'),
      mkScore('a2', 'Fran', '5:00', 'time'),
      mkScore('a3', 'Fran', '6:00', 'time'),
    ];
    const nivel1 = await callFitnessLevel(page, profiles3, scoresFran, 'a1', 'coach-1');
    assert.strictEqual(nivel1, 100, `caso 1: el mejor tiempo debería dar percentil 100, salió ${nivel1}`);

    // --- Caso 2: sin coach vinculado -> null (no hay con quién comparar) ---
    const nivel2 = await callFitnessLevel(page, profiles3, scoresFran, 'a1', null);
    assert.strictEqual(nivel2, null, 'caso 2: sin coach_id debería devolver null');

    // --- Caso 3: el peor de los 3 -> percentil 0 ---
    const nivel3 = await callFitnessLevel(page, profiles3, scoresFran, 'a3', 'coach-1');
    assert.strictEqual(nivel3, 0, `caso 3: el peor tiempo debería dar percentil 0, salió ${nivel3}`);

    // --- Caso 4: movimiento rounds_reps no se cuenta -> sin datos válidos, null ---
    const scoresRoundsReps = [
      mkScore('a1', 'Murph', '5 rounds + 10', 'rounds_reps'),
      mkScore('a2', 'Murph', '4 rounds + 2', 'rounds_reps'),
      mkScore('a3', 'Murph', '3 rounds + 0', 'rounds_reps'),
    ];
    const nivel4 = await callFitnessLevel(page, profiles3, scoresRoundsReps, 'a1', 'coach-1');
    assert.strictEqual(nivel4, null, `caso 4: rounds_reps no debería rankearse, salió ${nivel4}`);

    // --- Caso 5: invisible para un coach (via renderFitnessLevel) ---
    await page.evaluate(() => {
      currentUser = { id: 'coach-1' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
    });
    const htmlCoach = await page.evaluate(async ({ profiles, scores }) => {
      sb = window.__buildMock(profiles, scores);
      await renderFitnessLevel({ role: 'coach', coach_id: null }, 'coach-1');
      return document.getElementById('homeFitnessLevelCard').style.display;
    }, { profiles: profiles3, scores: scoresFran });
    assert.strictEqual(htmlCoach, 'none', 'caso 5: la tarjeta debería quedar oculta para un coach');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — fitness-level: "Tu nivel" calcula el percentil promedio contra compañeros reales, oculta sin coach vinculado, excluye rounds_reps (no comparable de forma justa), y es invisible para un coach.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
