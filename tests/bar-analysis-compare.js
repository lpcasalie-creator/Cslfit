'use strict';
// Test de regresión de "Comparar análisis" y trayectoria coloreada en
// Análisis de Barra (pedido: "agregar características de una app de
// análisis de VBT como Arcus o WL analista"). Cubre:
// 1. Los selects de comparación se llenan con los análisis guardados.
// 2. Comparar arma ambos canvases (trayectoria + velocidad) sin error, y
//    muestra la leyenda con movimiento y fecha de cada lado.
// 3. Elegir el mismo análisis en ambos lados avisa en vez de comparar.
// 4. drawBarTrajectory sin calibRatio no rompe (análisis viejo, un solo
//    color) — no deja de mostrar la trayectoria por no poder colorearla.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8161;

function buildMockFn(rows){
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
        if(table === 'wl_analysis') return resolve({ data: rows, error: null });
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

    const rows = [
      { id:'w1', user_id:'a1', movement:'Snatch', peak_velocity:1.2, avg_velocity:0.9, calib_ratio:1, weight_kg:40, created_at:'2026-11-01T00:00:00Z',
        points:[{t:0,x:0,y:0},{t:0.5,x:20,y:-50},{t:1,x:40,y:-100}] },
      { id:'w2', user_id:'a1', movement:'Snatch', peak_velocity:1.5, avg_velocity:1.1, calib_ratio:1, weight_kg:45, created_at:'2026-12-01T00:00:00Z',
        points:[{t:0,x:5,y:5},{t:0.4,x:25,y:-40},{t:0.8,x:50,y:-90}] },
    ];
    await page.evaluate((r) => { sb = window.__buildMock(r); }, rows);
    await page.evaluate(() => {
      currentUser = { id: 'a1', email: 'daniel@test.com' };
      currentProfile = { role: 'athlete', full_name: 'Daniel' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('analysis');
    });
    await page.waitForTimeout(250);

    // --- 1. Los selects se llenan con los 2 análisis guardados ---
    const optionsA = await page.evaluate(() => Array.from(document.getElementById('barCompareA').options).map(o=>o.textContent));
    console.log('Opciones del select A:', optionsA);
    assert.ok(optionsA.some(t=>t.includes('Snatch')) , 'El select A debería listar los análisis guardados');
    assert.strictEqual(optionsA.length, 3, 'Debería haber 3 opciones: "— Elige uno —" + 2 análisis'); // placeholder + 2

    // --- 2. Comparar arma ambos canvases con la leyenda correcta ---
    await page.evaluate(() => {
      document.getElementById('barCompareA').value = 'w1';
      document.getElementById('barCompareB').value = 'w2';
      compareBarAnalyses();
    });
    await page.waitForTimeout(150);
    const resultHtml = await page.evaluate(() => document.getElementById('barCompareResult').innerHTML);
    console.log('Resultado de comparar:', resultHtml);
    assert.ok(resultHtml.includes('barCompareTraj') && resultHtml.includes('barCompareVel'), 'Deberían crearse los 2 canvases de comparación');
    // Fix (auditoría de accesibilidad propia): los 2 canvases ahora también
    // llevan un aria-label que repite los nombres de movimiento — ya no
    // alcanza con contar exactamente 2 apariciones de "Snatch" (la leyenda
    // de texto), pero sigue valiendo chequear que la leyenda EN SÍ (el <p>
    // antes de los canvases) los mencione a ambos.
    const leyenda = resultHtml.split('<canvas')[0];
    assert.ok((leyenda.match(/Snatch/g)||[]).length === 2, 'La leyenda debería mencionar el movimiento de ambos lados');
    assert.ok(resultHtml.includes('01-11-2026') || resultHtml.includes('11/1/2026') || resultHtml.includes('2026'), 'La leyenda debería mostrar alguna fecha');

    // --- 3. Mismo análisis en ambos lados: avisa, no compara ---
    await page.evaluate(() => {
      document.getElementById('barCompareResult').innerHTML = ''; // limpiar para verificar que no se vuelve a llenar
      document.getElementById('barCompareA').value = 'w1';
      document.getElementById('barCompareB').value = 'w1';
      compareBarAnalyses();
    });
    await page.waitForTimeout(150);
    const resultAfterSame = await page.evaluate(() => document.getElementById('barCompareResult').innerHTML);
    assert.strictEqual(resultAfterSame, '', 'Elegir el mismo análisis en ambos lados no debería armar la comparación');

    // --- 4. drawBarTrajectory sin calibRatio no rompe (análisis viejo) ---
    await page.evaluate(() => {
      const el = document.createElement('canvas');
      el.id = 'tmpTrajCanvas'; el.width = 300; el.height = 180;
      document.body.appendChild(el);
      drawBarTrajectory('tmpTrajCanvas', [{t:0,x:0,y:0},{t:1,x:50,y:-50}]); // sin calibRatio
    });
    await page.waitForTimeout(100);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — bar-analysis-compare: los selects se llenan, comparar arma ambos gráficos con su leyenda, evita comparar un análisis consigo mismo, y la trayectoria sin calibración no rompe.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
