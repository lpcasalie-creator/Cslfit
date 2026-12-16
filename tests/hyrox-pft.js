'use strict';
// Test de regresión del PFT de HYROX (pedido: "también al PFT, que es como
// la prueba oficial de Hyrox"). El PFT se guarda en la MISMA tabla que la
// carrera completa (hyrox_results) con result_type='pft' — el riesgo real es
// que se mezcle con el historial/gráfico de carreras o viceversa. Cubre:
// 1. Guardar un PFT inserta con result_type='pft' y division=null.
// 2. El historial/gráfico de CARRERAS no muestra el PFT.
// 3. El historial/gráfico de PFT no muestra la carrera.
// 4. Borrar un PFT funciona sin tocar las carreras.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8150;

function buildMockFn(){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){
        window.__calls.push(['insert', table, row]);
        const full = { id: 'new-pft-id', ...row };
        window.__extra[table] = window.__extra[table] || [];
        window.__extra[table].push(full);
        return { data: [full], error: null };
      },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      delete(){
        return { eq(field, val){
          window.__calls.push(['delete', table, field, val]);
          window.__extra[table] = (window.__extra[table]||[]).filter(r=>r[field]!==val);
          return { then(resolve){ resolve({ data: null, error: null }); } };
        } };
      },
      then(resolve){
        const now = Date.now();
        const daysAgo = (n) => new Date(now - n*86400000).toISOString().slice(0,10);
        if(table === 'hyrox_results'){
          const base = [
            { id:'r1', user_id:'a1', race_date: daysAgo(40), division:'open_m', race_name:'HYROX Santiago', total_seconds:4600, splits:null, result_type:'race' },
          ];
          return resolve({ data: base.concat(window.__extra['hyrox_results']||[]), error: null });
        }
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
      window.__calls = []; window.__extra = {};
      sb = window.__buildMock();
      currentUser = { id: 'a1' };
      currentProfile = { role: 'athlete', full_name: 'Ejemplo' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('hyrox');
    });
    await page.waitForTimeout(300);

    // --- 1. Guardar un PFT ---
    await page.evaluate(() => {
      document.getElementById('pftDate').value = '2026-12-01';
      document.getElementById('pftName').value = 'PFT en el box';
      document.getElementById('pftTotalTime').value = '22:30';
    });
    await page.evaluate(() => saveHyroxPftResult(document.querySelector('button[onclick="saveHyroxPftResult(this)"]')));
    await page.waitForTimeout(200);
    const insertCall = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='hyrox_results'));
    console.log('Insert de PFT:', JSON.stringify(insertCall));
    assert.ok(insertCall, 'No se encontró el insert en hyrox_results');
    assert.strictEqual(insertCall[2].result_type, 'pft');
    assert.strictEqual(insertCall[2].division, null);
    assert.strictEqual(insertCall[2].total_seconds, 1350);

    // --- 2. Historial de carreras NO incluye el PFT ---
    const raceHtml = await page.evaluate(() => document.getElementById('hyroxHistory').innerHTML);
    console.log('Historial de carreras incluye "22:30"?', raceHtml.includes('22:30'));
    assert.ok(!raceHtml.includes('22:30'), 'El historial de carreras no debería mostrar el tiempo del PFT');
    assert.ok(raceHtml.includes('HYROX Santiago'), 'El historial de carreras debería seguir mostrando la carrera real');

    // --- 3. Historial de PFT NO incluye la carrera ---
    const pftHtml = await page.evaluate(() => document.getElementById('hyroxPftHistory').innerHTML);
    console.log('Historial de PFT incluye "HYROX Santiago"?', pftHtml.includes('HYROX Santiago'));
    assert.ok(!pftHtml.includes('HYROX Santiago'), 'El historial de PFT no debería mostrar la carrera real');
    assert.ok(pftHtml.includes('PFT en el box'), 'El historial de PFT debería mostrar el PFT recién guardado');

    // --- 4. Borrar el PFT funciona ---
    await page.evaluate(async () => {
      window.confirm = () => true;
      await delHyroxPftResult('new-pft-id');
    });
    await page.waitForTimeout(200);
    const pftHtmlAfterDelete = await page.evaluate(() => document.getElementById('hyroxPftHistory').innerHTML);
    assert.ok(!pftHtmlAfterDelete.includes('PFT en el box'), 'El PFT borrado no debería seguir en su historial');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — hyrox-pft: guarda sin división, no se mezcla con el historial de carreras ni viceversa, y borra correctamente.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
