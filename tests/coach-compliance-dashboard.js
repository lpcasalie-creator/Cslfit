'use strict';
// Pedido de Luis ("buscar mejoras comparándonos con otras apps... visual,
// eficiente y práctica"). El research sobre TrainHeroic destaca su
// dashboard de coach centrado en "compliance" (% de alumnos entrenando
// regular), no solo en qué entrenó cada uno. Mis Alumnos ya mostraba esto
// POR FILA ("Actividad: hace Xd", en rojo si está inactivo) — se agrega
// un número agregado arriba de la lista para ver el panorama general sin
// leer fila por fila, reusando _isInactive (ya calculado con
// getLastActivityMap, misma definición de "actividad" de toda la app) —
// sin ninguna consulta nueva a Supabase. Cubre:
//
// 1. Cuenta bien "cumplieron" (actividad en los últimos 7 días) vs. el
//    total de alumnos, y calcula el % correcto.
// 2. Un alumno sin NINGUNA actividad registrada (nunca entrenó) cuenta
//    como "no cumplió", no como un caso aparte que rompa el cálculo.
// 3. 0 alumnos cumpliendo da 0% (no NaN ni división por cero).
// 4. Todos cumpliendo da 100%.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8202;

function buildMockFn(profiles, recentScoreUserIds){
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
        if(table === 'scores'){
          const now = new Date().toISOString();
          return resolve({ data: recentScoreUserIds.map(id => ({ user_id: id, created_at: now })), error: null });
        }
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

function mkProfile(id, name){
  return { id, full_name: name, email: `${id}@test.com`, role: 'athlete', coach_id: 'coach-1', plan: 'tracking', last_payment_date: null, created_at: '2026-01-01', trial_ends_at: null };
}

async function renderWith(page, profiles, recentScoreUserIds){
  return page.evaluate(async ({ profiles, recentScoreUserIds }) => {
    sb = window.__buildMock(profiles, recentScoreUserIds);
    await renderAthletesList();
    return document.getElementById('athletesList').innerHTML;
  }, { profiles, recentScoreUserIds });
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
    await page.evaluate(() => {
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
    });

    // --- Caso 1 + 2: 1 de 3 cumplió (uno activo, uno viejo/inactivo
    // implícito por no tener fila reciente, uno que nunca tuvo actividad) ---
    const profiles3 = [mkProfile('a1', 'Daniel'), mkProfile('a2', 'Camila'), mkProfile('a3', 'Pedro')];
    const html1 = await renderWith(page, profiles3, ['a1']);
    assert.ok(html1.includes('Cumplimiento'), 'caso 1: debería mostrar la tarjeta de cumplimiento');
    assert.ok(html1.includes('33%'), `caso 1: 1 de 3 debería dar 33%, salió: ${html1.match(/\d+%/)}`);
    assert.ok(html1.includes('1/3'), `caso 1: debería mostrar "1/3 entrenaron...", salió: ${html1}`);

    // --- Caso 3: 0 de N cumpliendo da 0%, no NaN ---
    const html0 = await renderWith(page, profiles3, []);
    assert.ok(html0.includes('0%'), `caso 3: 0 de 3 debería dar 0%, salió: ${html0.match(/\d+%/)}`);
    assert.ok(!html0.includes('NaN'), 'caso 3: nunca debería mostrar NaN');

    // --- Caso 4: todos cumpliendo da 100% ---
    const html100 = await renderWith(page, profiles3, ['a1', 'a2', 'a3']);
    assert.ok(html100.includes('100%'), `caso 4: 3 de 3 debería dar 100%, salió: ${html100.match(/\d+%/)}`);
    assert.ok(html100.includes('3/3'), `caso 4: debería mostrar "3/3 entrenaron...", salió: ${html100}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — coach-compliance-dashboard: Mis Alumnos muestra un % de cumplimiento agregado (actividad en los últimos 7 días), contando bien a quien nunca entrenó, sin NaN en los bordes (0% y 100%).');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
