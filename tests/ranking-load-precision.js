'use strict';
// Test de regresión — hallazgo real al investigar el reporte de Luis en
// modo TV ("un número gigante y cortado, 151.9536246660..."). No era solo
// un problema de layout (eso ya se arregló en tv-mode.js): había un bug
// de datos real detrás.
//
// 1. saveRM() calcula el 1RM con epley(w,r) — si `w` viene de una
//    conversión lb->kg, el resultado puede tener decimales interminables.
//    Antes se guardaba `String(lastRM)` sin redondear. Ahora se redondea a
//    1 decimal (mismo criterio que fmtWeight/kgToWeightInputVal) antes de
//    insertar.
// 2. loadRanking() mostraba score_type==='load' con escapeHtml(r.result) —
//    el string crudo guardado, SIN pasar por fmtWeight() como hace el
//    resto de la app (historial de RM, Scores...) — así que incluso un
//    valor viejo ya guardado sin redondear se veía garabateado en el
//    ranking. Ahora pasa por fmtWeight(), igual que en todas partes.
//    "reps" (texto simple tipeado a mano, sin conversión de por medio) se
//    deja intacto a propósito.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8214;

function buildMockFn(scoreRows){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ window.__insertedRows = window.__insertedRows || []; window.__insertedRows.push(row); return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: [{ id: 'a1', full_name: 'Daniel' }, { id: 'a2', full_name: 'Camila' }], error: null });
        if(table === 'scores') return resolve({ data: scoreRows, error: null });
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

    // --- 1. Ranking de score_type='load' con un valor viejo sin redondear ---
    const scoreRows = [
      { user_id: 'a1', name: 'Back Squat', result: '151.95362466602325', score_type: 'load', created_at: '2026-01-05T10:00:00Z' },
      { user_id: 'a2', name: 'Back Squat', result: '120', score_type: 'load', created_at: '2026-01-05T10:00:00Z' },
    ];
    const html = await page.evaluate(async ({ scoreRows }) => {
      sb = window.__buildMock(scoreRows);
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach' };
      currentWeightUnit = 'kg';
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      document.getElementById('rankingMovement').innerHTML = '<option value="Back Squat" selected>Back Squat</option>';
      await loadRanking();
      return document.getElementById('rankingList').innerHTML;
    }, { scoreRows });
    assert.ok(!html.includes('151.95362466602325'), `caso 1: no debería mostrarse el float crudo sin redondear, salió: ${html}`);
    assert.ok(html.includes('152.0 kg'), `caso 1: debería mostrarse formateado con fmtWeight (152.0 kg), salió: ${html}`);
    assert.ok(html.includes('120.0 kg'), `caso 1: el otro registro también debería pasar por fmtWeight, salió: ${html}`);

    // --- 2. saveRM() redondea antes de guardar (no repite el bug a futuro) ---
    const inserted = await page.evaluate(async () => {
      window.__insertedRows = [];
      currentUser = { id: 'a1' };
      currentWeightUnit = 'lb';
      document.getElementById('rmMovement').value = 'Back Squat';
      document.getElementById('rmWeight').value = '333';
      document.getElementById('rmReps').value = '7'; // fuerza un epley() con decimales largos
      calcRM();
      const btn = document.createElement('button');
      await saveRM(btn);
      return window.__insertedRows;
    });
    assert.strictEqual(inserted.length, 1, 'saveRM() debería insertar un registro');
    const resultGuardado = inserted[0].result;
    assert.ok(/^\d+(\.\d)?$/.test(resultGuardado), `caso 2: el valor guardado debería tener a lo sumo 1 decimal, salió: "${resultGuardado}"`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — ranking-load-precision: el ranking de cargas se muestra formateado (fmtWeight) en vez del float crudo, y saveRM() redondea antes de guardar.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
