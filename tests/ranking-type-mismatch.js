'use strict';
// Test de regresión del Ranking (coach) — hallazgo real durante una auditoría
// de rutina: loadRanking() tomaba scoreType de rows[0] a ciegas y lo aplicaba
// a TODOS los registros de ese nombre de movimiento, sin importar de qué
// alumno vinieran. Si dos alumnos compartían el nombre de un movimiento
// (ej. "Fran") pero uno lo cargó con un score_type distinto al resto (typo,
// u otro ejercicio que coincide en nombre), su valor se reinterpretaba como
// si fuera del tipo ajeno — un "102" (carga) leído como tiempo da "01:42",
// un resultado absurdo que además GANABA la medalla de oro por delante de un
// 5:30 real. Mismo hallazgo que ya forzó el fix de drawScoreChart tiempo
// atrás ("un registro viejo mal tipeado tapaba el gráfico completo"), nunca
// aplicado acá. Fix: el tipo "oficial" se toma de la entrada MÁS RECIENTE, y
// se descartan del ranking las que no coincidan.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8147;

function buildMockFn(){
  function chain(table){
    const api = {
      select(){ return api; }, neq(){ return api; }, is(){ return api; },
      order(){ return api; }, in(){ return api; }, limit(){ return api; },
      gte(){ return api; }, lte(){ return api; },
      eq(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: [{ id: 'a1', full_name: 'Ana' }, { id: 'a2', full_name: 'Pedro' }, { id: 'a3', full_name: 'Luz' }], error: null });
        if(table === 'scores') return resolve({
          data: [
            { user_id: 'a1', name: 'Fran', result: '5:30', score_type: 'time', created_at: '2026-11-01' },
            { user_id: 'a2', name: 'Fran', result: '102', score_type: 'load', created_at: '2026-11-02' },
            { user_id: 'a3', name: 'Fran', result: '4:50', score_type: 'time', created_at: '2026-11-03' },
          ],
          error: null,
        });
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
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });
    await page.evaluate(() => {
      sb = window.__buildMock();
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('ranking');
    });
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      const sel = document.getElementById('rankingMovement');
      sel.innerHTML = '<option value="Fran">Fran</option>';
      sel.value = 'Fran';
      loadRanking();
    });
    await page.waitForTimeout(250);
    const html = await page.evaluate(() => document.getElementById('rankingList').innerHTML);
    console.log('Ranking resultante:', html.replace(/\s+/g, ' ').trim());

    assert.ok(!html.includes('Pedro'), 'Pedro (entrada con score_type distinto, "102" leído como tiempo) no debería aparecer en el ranking');
    assert.ok(html.includes('Luz') && html.includes('04:50'), 'Luz (4:50, el tiempo real más rápido) debería aparecer y ganar');
    assert.ok(html.includes('Ana') && html.includes('05:30'), 'Ana (5:30) debería aparecer en segundo lugar');
    const idxLuz = html.indexOf('Luz'), idxAna = html.indexOf('Ana');
    assert.ok(idxLuz < idxAna, 'Luz (más rápida) debería listarse antes que Ana');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — ranking-type-mismatch: la entrada con score_type distinto queda excluida, el ranking entre tiempos reales queda correcto.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
