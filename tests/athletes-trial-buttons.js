'use strict';
// Test de regresión de "Mis Alumnos": con el botón "+7 días de prueba del
// generador" (ver generator-trial.js), la zona de configuración de cada
// alumno (plan/pago/prueba) llegó a 6-7 controles apretados en una fila —
// el mismo problema de saturación visual que ya se había resuelto antes
// separando esa zona del resto del todo, reapareciendo un nivel más abajo.
// Fix: las 2 acciones de prueba (la general de trial_ends_at y la del
// Generador) quedan detrás de un toggle "Prueba ▾", mismo patrón que ya usa
// "+ con detalle" para el formulario de pago. Cubre:
// 1. Por default, los botones de prueba están ocultos — solo se ve el toggle.
// 2. Tocar el toggle los muestra: "Iniciar prueba (7 días)"/"Terminar
//    prueba" (según trial_ends_at) y "+7 días de prueba del generador"
//    (solo si plan !== 'coached').
// 3. Un alumno "Con programación" no ve el botón del generador ni aunque
//    despliegue el toggle (no aplica a ese plan).
// 4. Tocar el toggle de nuevo los vuelve a ocultar.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8183;

function buildMockFn(){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock', ...row }], error: null }; },
      update(row){
        const chainObj = { eq(){ return chainObj; }, then(resolve){ resolve({ data: null, error: null }); } };
        return chainObj;
      },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table==='profiles') return resolve({ data: [
          { id:'a1', full_name:'Daniel Rojas', email:'daniel@test.com', role:'athlete', coach_id:'coach-1', plan:'tracking', last_payment_date:null, created_at:'2026-01-01', trial_ends_at:null, tracking_trial_ends_at:null },
          { id:'a2', full_name:'Camila Soto', email:'camila@test.com', role:'athlete', coach_id:'coach-1', plan:'coached', last_payment_date:null, created_at:'2026-01-01', trial_ends_at:null, tracking_trial_ends_at:null },
        ], error: null });
        resolve({ data: [], error: null });
      },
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
    await page.evaluate(() => {
      sb = window.__buildMock();
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('athletes');
    });
    await page.waitForTimeout(250);

    // --- 1. Por default, ocultos ---
    const before = await page.evaluate(() => ({
      a1Display: document.getElementById('trialButtons_a1').style.display,
      a2Display: document.getElementById('trialButtons_a2').style.display,
    }));
    assert.strictEqual(before.a1Display, 'none', 'Los botones de prueba de Daniel deberían arrancar ocultos');
    assert.strictEqual(before.a2Display, 'none', 'Los botones de prueba de Camila deberían arrancar ocultos');

    // --- 2. Desplegar el toggle de Daniel (tracking, sin trial_ends_at) ---
    const a1 = await page.evaluate(() => {
      toggleTrialButtons('a1');
      const el = document.getElementById('trialButtons_a1');
      return { display: el.style.display, html: el.innerHTML };
    });
    assert.strictEqual(a1.display, 'flex', 'Tras tocar el toggle, los botones de Daniel deberían mostrarse');
    assert.ok(/Iniciar prueba \(7 días\)/.test(a1.html), 'Sin trial_ends_at, debería verse "Iniciar prueba (7 días)"');
    assert.ok(/\+7 días de prueba del generador/.test(a1.html), 'Daniel es "Solo seguimiento" — debería ver el botón del generador');

    // --- 3. Camila es "Con programación" — no ve el botón del generador ---
    const a2 = await page.evaluate(() => {
      toggleTrialButtons('a2');
      const el = document.getElementById('trialButtons_a2');
      return { display: el.style.display, html: el.innerHTML };
    });
    assert.strictEqual(a2.display, 'flex', 'Tras tocar el toggle, los botones de Camila deberían mostrarse');
    assert.ok(!/\+7 días de prueba del generador/.test(a2.html), 'Camila es "Con programación" — NO debería ver el botón del generador');

    // --- 4. Volver a tocar el toggle los oculta de nuevo ---
    const a1Again = await page.evaluate(() => {
      toggleTrialButtons('a1');
      return document.getElementById('trialButtons_a1').style.display;
    });
    assert.strictEqual(a1Again, 'none', 'Tocar el toggle de nuevo debería volver a ocultar los botones');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — athletes-trial-buttons: los botones de prueba (general + generador) quedan colapsados detrás de un toggle en vez de saturar la fila de cada alumno.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
