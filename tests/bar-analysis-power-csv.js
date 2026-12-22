'use strict';
// Test de regresión de potencia y exportar CSV en Análisis de Barra (pedido:
// "agregar características de una app de análisis de VBT como Arcus o WL
// analista"). La app YA tenía calibración + marcado manual + velocidad —
// esto cubre las 2 mejoras que reutilizan esos mismos datos sin tocar el
// cálculo de velocidades (_barComputeVelocities). Cubre:
// 1. Sin peso cargado: no se muestra ninguna línea de potencia (opcional).
// 2. Con peso cargado: potencia pico/promedio correctas (F=peso×9.81, P=F×v).
// 3. Guardar el análisis incluye weight_kg en el insert.
// 4. El CSV exportado (_buildBarCsv) tiene las columnas y valores correctos,
//    con y sin peso.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8160;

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
        return { data: [{ id: 'mock-id', ...row }], error: null };
      },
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
    await page.evaluate(() => {
      window.__calls = [];
      sb = window.__buildMock();
      currentUser = { id: 'a1', email: 'daniel@test.com' };
      currentProfile = { role: 'athlete', full_name: 'Daniel' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('analysis');
    });
    await page.waitForTimeout(200);

    // --- Puntos de prueba: 1 segmento, 1 m en 1 s a 1 cm/pixel = 1 m/s ---
    await page.evaluate(() => {
      barCalibRatio = 1; // cm/pixel
      barPoints = [{t:0, x:0, y:0}, {t:1, x:100, y:0}];
    });

    // --- 1. Sin peso: calcular métricas no muestra potencia ---
    await page.evaluate(() => {
      document.getElementById('barWeightKg').value = '';
      calculateBarMetrics();
    });
    let html = await page.evaluate(() => document.getElementById('barResults').innerHTML);
    assert.ok(html.includes('Velocidad pico') && !html.includes('Potencia'), 'Sin peso no debería mostrar potencia');

    // --- 2. Con peso (10kg): potencia correcta (1 m/s * 10kg * 9.81 = 98.1 W) ---
    await page.evaluate(() => {
      document.getElementById('barWeightKg').value = '10';
      calculateBarMetrics();
    });
    html = await page.evaluate(() => document.getElementById('barResults').innerHTML);
    console.log('Resultados con peso:', html);
    assert.ok(html.includes('Potencia pico') && html.includes('98 W'), `Debería mostrar potencia pico ~98W, llegó: "${html}"`);

    // --- 3. Guardar incluye weight_kg ---
    await page.evaluate(() => { document.getElementById('barMovementName').value = 'Snatch'; });
    await page.evaluate(() => saveBarAnalysis(document.querySelector('button[onclick="saveBarAnalysis(this)"]')));
    await page.waitForTimeout(200);
    const insertCall = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='wl_analysis'));
    console.log('Insert de wl_analysis:', JSON.stringify(insertCall));
    assert.ok(insertCall, 'No se encontró el insert en wl_analysis');
    assert.strictEqual(insertCall[2].weight_kg, 10);

    // --- 4. CSV: columnas y valores correctos, con y sin peso ---
    const csvSinPeso = await page.evaluate(() => _buildBarCsv([{t:0,x:0,y:0},{t:1,x:100,y:0}], 1, null));
    console.log('CSV sin peso:', csvSinPeso);
    assert.ok(csvSinPeso.startsWith('t_s,x_px,y_px,velocity_m_s\n'), 'El header sin peso no debería tener columna de potencia');
    assert.ok(csvSinPeso.includes('1.000,100.0,0.0,1.0000'), `Debería incluir la fila con velocidad 1.0000, llegó: "${csvSinPeso}"`);

    const csvConPeso = await page.evaluate(() => _buildBarCsv([{t:0,x:0,y:0},{t:1,x:100,y:0}], 1, 10));
    console.log('CSV con peso:', csvConPeso);
    assert.ok(csvConPeso.startsWith('t_s,x_px,y_px,velocity_m_s,power_w\n'), 'El header con peso debería tener columna de potencia');
    assert.ok(csvConPeso.includes('98.1'), `Debería incluir la potencia (98.1W), llegó: "${csvConPeso}"`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — bar-analysis-power-csv: potencia opcional y correcta, se guarda bien, y el CSV exportado tiene las columnas y valores esperados.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
