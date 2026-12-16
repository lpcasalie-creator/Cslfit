'use strict';
// Test de regresión de postas sueltas de HYROX (pedido: "¿solo la carrera? O
// movimientos por separado también?" → "agregar el registro dedicado").
// Cubre:
// 1. Guardar una posta suelta escribe en hyrox_station_logs con los campos
//    correctos (station_key, division, time_seconds, log_date).
// 2. El gráfico de progreso por posta combina los registros sueltos CON los
//    splits ya guardados en una carrera completa (hyrox_results.splits) para
//    la MISMA posta, en orden cronológico (antiguo → reciente) — no solo una
//    de las dos fuentes.
// 3. Borrar un registro suelto lo saca del historial.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8149;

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
        const full = { id: 'new-id', ...row };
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
            { id:'r1', user_id:'a1', race_date: daysAgo(60), division:'open_m', race_name:'HYROX Santiago', total_seconds:4600, splits:{sled_push:52}, result_type:'race' },
          ];
          return resolve({ data: base.concat(window.__extra['hyrox_results']||[]), error: null });
        }
        if(table === 'hyrox_station_logs'){
          const base = [
            { id:'s1', user_id:'a1', station_key:'sled_push', division:'open_m', time_seconds:48, log_date: daysAgo(30), note:null },
          ];
          return resolve({ data: base.concat(window.__extra['hyrox_station_logs']||[]), error: null });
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
      window.__capturedPoints = null;
      const orig = drawLineChart;
      window.drawLineChart = function(canvasId, points, opts){
        if(canvasId === 'hyroxStationChart') window.__capturedPoints = points;
        return orig(canvasId, points, opts);
      };
      showView('hyrox');
    });
    await page.waitForTimeout(300);

    // --- 1. Guardar una posta suelta ---
    await page.evaluate(() => {
      document.getElementById('hyroxStationPicker').value = 'sled_push';
      document.getElementById('hyroxStationDate').value = '2026-12-10';
      document.getElementById('hyroxStationTime').value = '0:45';
      document.getElementById('hyroxStationNote').value = 'carga oficial';
    });
    await page.evaluate(() => saveHyroxStationLog(document.querySelector('button[onclick="saveHyroxStationLog(this)"]')));
    await page.waitForTimeout(200);
    const insertCall = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='hyrox_station_logs'));
    console.log('Insert de posta suelta:', JSON.stringify(insertCall));
    assert.ok(insertCall, 'No se encontró el insert en hyrox_station_logs');
    assert.strictEqual(insertCall[2].station_key, 'sled_push');
    assert.strictEqual(insertCall[2].division, 'open_m');
    assert.strictEqual(insertCall[2].time_seconds, 45);
    assert.strictEqual(insertCall[2].log_date, '2026-12-10');

    // --- 2. Gráfico combina carrera + posta suelta, en orden cronológico ---
    const points = await page.evaluate(() => {
      document.getElementById('hyroxStationChartPicker').value = 'sled_push';
      drawHyroxStationChart();
      return window.__capturedPoints;
    });
    console.log('Puntos del gráfico sled_push:', JSON.stringify(points));
    assert.strictEqual(points.length, 3, `Debería combinar 3 puntos (1 split de carrera + 2 postas sueltas), llegaron ${points.length}`);
    const values = points.map(p=>p.value);
    assert.deepStrictEqual(values, [52, 48, 45], 'El orden cronológico (antiguo→reciente) no es el esperado');

    // --- 3. Borrar funciona ---
    await page.evaluate(async () => {
      window.confirm = () => true; // confirmDelete usa confirm() nativo
      await delHyroxStationLog('new-id');
    });
    await page.waitForTimeout(200);
    const historyAfterDelete = await page.evaluate(() => document.getElementById('hyroxStationHistory').innerHTML);
    assert.ok(!historyAfterDelete.includes('00:45'), 'El registro borrado no debería seguir en el historial');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — hyrox-station-log: guarda, combina con splits de carrera en orden cronológico, y borra correctamente.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
