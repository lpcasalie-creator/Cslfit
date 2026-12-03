'use strict';
// Test de regresión de la semana de prueba gratis (pedido: "ofrecer una
// semana de prueba gratis a alumnos"). Decisión explícita de Luis: nada
// bloquea el acceso automáticamente — es un recordatorio, igual criterio que
// last_payment_date (tampoco restringe nada por su cuenta). Cubre:
//
// 1. Lado coach: "Iniciar prueba (7 días)" escribe trial_ends_at = hoy+7 con
//    el mismo patrón seguro .eq('id',...).eq('coach_id',...) que el resto de
//    las acciones sobre un alumno.
// 2. Lado alumno (Home): el aviso de prueba solo se muestra cuando importa
//    (quedan <=2 días, o ya venció) — nunca con días de sobra.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8144;

function buildCoachMockFn(){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(row){
        const chainObj = { eq(field, val){ window.__calls.push([table, row, field, val]); return chainObj; }, then(resolve){ resolve({ data: null, error: null }); } };
        return chainObj;
      },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: [{ id: 'a1', full_name: 'Daniel', email: 'daniel@test.com', role: 'athlete', coach_id: 'coach-1', plan: 'tracking', last_payment_date: null, created_at: '2026-01-01', trial_ends_at: null }], error: null });
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

function buildAthleteMockFn(trialDate){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){
        if(table === 'profiles') return { data: { id: 'a1', role: 'athlete', plan: 'tracking', full_name: 'Daniel', trial_ends_at: trialDate }, error: null };
        return { data: null, error: null };
      },
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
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

    // --- Lado coach ---
    await page.addScriptTag({ content: `window.__buildCoachMock = ${buildCoachMockFn.toString()};` });
    await page.evaluate(() => {
      window.__calls = [];
      sb = window.__buildCoachMock();
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('athletes');
    });
    await page.waitForTimeout(250);
    const hasStartButton = await page.evaluate(() => document.getElementById('athletesList').innerHTML.includes('Iniciar prueba'));
    assert.strictEqual(hasStartButton, true, 'Falta el botón "Iniciar prueba (7 días)" en la fila del alumno');

    await page.evaluate(() => startAthleteTrial('a1'));
    await page.waitForTimeout(200);
    const calls = await page.evaluate(() => window.__calls);
    console.log('Llamadas tras "Iniciar prueba":', JSON.stringify(calls));
    const updateCall = calls.find(c => c[0] === 'profiles' && c[1].trial_ends_at);
    assert.ok(updateCall, 'No se encontró el update de profiles con trial_ends_at');
    assert.strictEqual(updateCall[2], 'id', 'El update no filtró por id de alumno');
    assert.strictEqual(updateCall[3], 'a1', 'El update no apuntó al alumno correcto');
    const hoy = new Date();
    const esperado = new Date(hoy); esperado.setDate(esperado.getDate() + 7);
    const esperadoStr = `${esperado.getFullYear()}-${String(esperado.getMonth()+1).padStart(2,'0')}-${String(esperado.getDate()).padStart(2,'0')}`;
    assert.strictEqual(updateCall[1].trial_ends_at, esperadoStr, `trial_ends_at debería ser hoy+7 (${esperadoStr})`);

    // --- Lado alumno (Home) ---
    await page.addScriptTag({ content: `window.__buildAthleteMock = ${buildAthleteMockFn.toString()};` });
    const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const casos = [
      { dias: 7, esperaVisible: false, nombre: '7 días restantes' },
      { dias: 2, esperaVisible: true, nombre: '2 días restantes' },
      { dias: 0, esperaVisible: true, nombre: 'termina hoy' },
      { dias: -5, esperaVisible: true, nombre: 'vencida hace 5 días' },
    ];
    for(const caso of casos){
      const d = new Date(); d.setDate(d.getDate() + caso.dias);
      await page.evaluate((trialDate) => { sb = window.__buildAthleteMock(trialDate); }, fmtDate(d));
      await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
      await page.waitForTimeout(150);
      const visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeTrialCard')).display !== 'none');
      console.log(`Caso "${caso.nombre}": visible=${visible} (esperado ${caso.esperaVisible})`);
      assert.strictEqual(visible, caso.esperaVisible, `Caso "${caso.nombre}" — visibilidad incorrecta del aviso de prueba`);
    }
    // Sin trial_ends_at: nunca debe mostrarse.
    await page.evaluate(() => { sb = window.__buildAthleteMock(null); });
    await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
    await page.waitForTimeout(150);
    const visibleSinTrial = await page.evaluate(() => getComputedStyle(document.getElementById('homeTrialCard')).display !== 'none');
    assert.strictEqual(visibleSinTrial, false, 'Sin trial_ends_at, el aviso no debería mostrarse');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — trial-feature: inicio de prueba, update seguro, y umbrales de aviso al alumno (7d/2d/hoy/vencida/sin-prueba), todo correcto.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
