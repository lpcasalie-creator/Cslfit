'use strict';
// Test de regresión del buscador en Mis Alumnos (análisis de experiencia del
// coach: "con un roster grande hay que scrollear toda la lista para
// encontrar a alguien"). Diseño: el input vive FUERA de athletesList para no
// perderse en cada re-render, y filtra en el cliente sobre lo ya cargado
// (_withPaymentCache), sin volver a consultar Supabase por cada letra. Cubre:
// 1. Sin término de búsqueda: aparecen todos los alumnos.
// 2. Con un término que matchea por nombre: solo aparece ese alumno.
// 3. Con un término que matchea por email: lo mismo.
// 4. Un término sin coincidencias muestra el estado vacío, no una lista rota.
// 5. El término persiste tras un re-render completo de la lista (ej. después
//    de una acción como "Marcar pagado hoy"), no se borra solo.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8158;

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
          { id:'a1', full_name:'Daniel Rojas', email:'daniel@test.com', role:'athlete', coach_id:'coach-1', plan:'tracking', last_payment_date:null, created_at:'2026-01-01', trial_ends_at:null },
          { id:'a2', full_name:'Camila Soto', email:'camila@test.com', role:'athlete', coach_id:'coach-1', plan:'tracking', last_payment_date:null, created_at:'2026-01-01', trial_ends_at:null },
          { id:'a3', full_name:null, email:'pedro@ejemplo.com', role:'athlete', coach_id:'coach-1', plan:'tracking', last_payment_date:null, created_at:'2026-01-01', trial_ends_at:null },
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

    // --- 1. Sin búsqueda: los 3 alumnos aparecen ---
    let html = await page.evaluate(() => document.getElementById('athleteRows').innerHTML);
    assert.ok(html.includes('Daniel Rojas') && html.includes('Camila Soto') && html.includes('pedro@ejemplo.com'), 'Sin búsqueda deberían aparecer los 3 alumnos');

    // --- 2. Buscar por nombre ---
    await page.evaluate(() => {
      document.getElementById('athleteSearchInput').value = 'camila';
      filterAthletesList();
    });
    await page.waitForTimeout(100);
    html = await page.evaluate(() => document.getElementById('athleteRows').innerHTML);
    assert.ok(html.includes('Camila Soto') && !html.includes('Daniel Rojas') && !html.includes('pedro@ejemplo.com'), 'Buscar "camila" debería mostrar solo a Camila');

    // --- 3. Buscar por email ---
    await page.evaluate(() => {
      document.getElementById('athleteSearchInput').value = 'pedro@ejemplo';
      filterAthletesList();
    });
    await page.waitForTimeout(100);
    html = await page.evaluate(() => document.getElementById('athleteRows').innerHTML);
    assert.ok(html.includes('pedro@ejemplo.com') && !html.includes('Daniel Rojas') && !html.includes('Camila Soto'), 'Buscar por email debería encontrar al alumno sin nombre');

    // --- 4. Sin coincidencias: estado vacío, no una lista rota ---
    await page.evaluate(() => {
      document.getElementById('athleteSearchInput').value = 'nadie-existe-zzz';
      filterAthletesList();
    });
    await page.waitForTimeout(100);
    html = await page.evaluate(() => document.getElementById('athleteRows').innerHTML);
    assert.ok(!html.includes('Daniel') && !html.includes('Camila') && !html.includes('pedro'), 'Sin coincidencias no debería mostrar ningún alumno');
    assert.ok(html.length > 0, 'Debería mostrar un estado vacío, no quedar en blanco');

    // --- 5. El término persiste tras un re-render completo ---
    await page.evaluate(() => {
      document.getElementById('athleteSearchInput').value = 'daniel';
      filterAthletesList();
    });
    await page.waitForTimeout(100);
    await page.evaluate(() => renderAthletesList()); // simula el re-render que dispara cualquier acción (marcar pagado, etc.)
    await page.waitForTimeout(200);
    const searchValue = await page.evaluate(() => document.getElementById('athleteSearchInput').value);
    html = await page.evaluate(() => document.getElementById('athleteRows').innerHTML);
    console.log('Búsqueda tras re-render:', searchValue, '| solo Daniel visible:', html.includes('Daniel Rojas') && !html.includes('Camila Soto'));
    assert.strictEqual(searchValue, 'daniel', 'El término de búsqueda no debería borrarse tras un re-render de la lista');
    assert.ok(html.includes('Daniel Rojas') && !html.includes('Camila Soto'), 'Tras el re-render, la lista debería seguir filtrada por el término que ya estaba escrito');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — athlete-search: filtra por nombre y email, maneja sin-coincidencias, y el término sobrevive a un re-render completo.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
