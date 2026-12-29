'use strict';
// Pedido de Luis ("mejoras chicas de experiencia del alumno"): el historial
// de Scores ya tiene un filtro por categoría (Girls/Hero/Personalizado),
// pero no hay forma de buscar por nombre — con muchos registros cargados,
// encontrar un WOD o movimiento puntual implica scrollear todo. Se agrega
// un buscador de texto libre (#scoreSearch) que filtra por nombre, sin
// pisar el filtro de categoría existente (los dos se combinan). Cubre:
//
// 1. Buscar por nombre filtra el historial (case-insensitive, substring).
// 2. Buscar + filtro de categoría se combinan (AND, no uno pisa al otro).
// 3. Una búsqueda sin resultados muestra un mensaje distinto al de "sin
//    scores registrados" (para no confundir "no cargaste nada" con "no
//    hay coincidencias").
// 4. Dejar el buscador vacío vuelve a mostrar todo (no rompe el flujo
//    existente sin buscar nada).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8194;

function buildMockFn(){
  function chain(table, state){
    const api = {
      select(){ return api; }, eq(){ return api; }, order(){ return api; }, limit(){ return api; },
      then(resolve){
        if(table === 'scores') resolve({ data: state.scores, error: null });
        else resolve({ data: [], error: null });
      },
    };
    return api;
  }
  const state = { scores: [] };
  return { mock: { from: (t) => chain(t, state) }, state };
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.addInitScript(buildMockFn.toString() + '\nwindow.__buildMock = buildMockFn;');
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    const SCORES = [
      { id: 's1', name: 'Back Squat', result: '140kg', category: 'custom', score_type: 'load', created_at: '2026-01-01' },
      { id: 's2', name: 'Front Squat', result: '110kg', category: 'custom', score_type: 'load', created_at: '2026-01-02' },
      { id: 's3', name: 'Fran', result: '4:32', category: 'girls', score_type: 'time', created_at: '2026-01-03' },
      { id: 's4', name: 'Murph', result: '52:10', category: 'hero', score_type: 'time', created_at: '2026-01-04' },
    ];

    // --- Caso 1: buscar por nombre filtra el historial (case-insensitive) ---
    const case1 = await page.evaluate(async (scores) => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      state.scores = scores;
      document.getElementById('scoreFilter').value = 'all';
      document.getElementById('scoreSearch').value = 'SQUAT';
      await renderScores();
      return document.getElementById('scoreList').textContent;
    }, SCORES);
    assert.ok(case1.includes('Back Squat'), 'caso 1: debería mostrar Back Squat al buscar "SQUAT"');
    assert.ok(case1.includes('Front Squat'), 'caso 1: debería mostrar Front Squat al buscar "SQUAT"');
    assert.ok(!case1.includes('Fran'), 'caso 1: no debería mostrar Fran al buscar "SQUAT"');
    assert.ok(!case1.includes('Murph'), 'caso 1: no debería mostrar Murph al buscar "SQUAT"');

    // --- Caso 2: buscar + filtro de categoría se combinan (AND) ---
    const case2 = await page.evaluate(async (scores) => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      state.scores = scores;
      document.getElementById('scoreFilter').value = 'girls';
      document.getElementById('scoreSearch').value = 'squat'; // ningún Girls se llama así
      await renderScores();
      return document.getElementById('scoreList').textContent;
    }, SCORES);
    assert.ok(!case2.includes('Back Squat') && !case2.includes('Front Squat') && !case2.includes('Fran'),
      'caso 2: filtro "girls" + búsqueda "squat" no debería mostrar nada (ningún Girls se llama así)');

    const case2b = await page.evaluate(async (scores) => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      state.scores = scores;
      document.getElementById('scoreFilter').value = 'girls';
      document.getElementById('scoreSearch').value = 'fran';
      await renderScores();
      return document.getElementById('scoreList').textContent;
    }, SCORES);
    assert.ok(case2b.includes('Fran'), 'caso 2b: filtro "girls" + búsqueda "fran" debería mostrar Fran');

    // --- Caso 3: búsqueda sin coincidencias muestra un mensaje propio ---
    const case3 = await page.evaluate(async (scores) => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      state.scores = scores;
      document.getElementById('scoreFilter').value = 'all';
      document.getElementById('scoreSearch').value = 'deadlift';
      await renderScores();
      return document.getElementById('scoreList').innerHTML;
    }, SCORES);
    assert.ok(case3.includes('coinci'), 'caso 3: sin coincidencias debería avisar que no hay coincidencias (no "sin scores registrados")');

    // --- Caso 4: dejar el buscador vacío vuelve a mostrar todo ---
    const case4 = await page.evaluate(async (scores) => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      state.scores = scores;
      document.getElementById('scoreFilter').value = 'all';
      document.getElementById('scoreSearch').value = '';
      await renderScores();
      return document.getElementById('scoreList').textContent;
    }, SCORES);
    assert.ok(['Back Squat','Front Squat','Fran','Murph'].every(n => case4.includes(n)),
      'caso 4: buscador vacío debería mostrar todos los scores');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — scores-search: el historial de Scores se puede filtrar por nombre, combinado con el filtro de categoría existente, y avisa cuando no hay coincidencias.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
