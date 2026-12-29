'use strict';
// Pedido de Luis ("buscar mejoras comparándonos con otras apps... visual,
// eficiente y práctica"). El research sobre Hevy destaca su gráfico de
// distribución muscular (qué grupos entrenaste) como un patrón fuerte de
// lo "visual". Se construye con barras simples (no un diagrama corporal
// — con 7 grupos genéricos, no zonas anatómicas finas, una barra es
// igual de informativa) en vez de inventar una taxonomía nueva: reusa
// MOVEMENT_MUSCLE_GROUP, la misma clasificación que ya existe en
// Movimientos. Cubre:
//
// 1. Cuenta solo nombres que matchean un movimiento individual conocido
//    (match normalizado, sin importar mayúsculas/acentos), dentro de la
//    ventana de 30 días.
// 2. Un nombre de WOD benchmark (ej. "Fran") no mapea a ningún grupo —
//    queda afuera del conteo, no se adivina.
// 3. Sin ningún movimiento clasificable en la ventana, la tarjeta queda
//    oculta (no se muestra una lista vacía ni confunde con "sin
//    actividad").
// 4. Invisible para un coach.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8200;

function buildMockFn(){
  function chain(table, state){
    const api = {
      select(){ return api; }, eq(){ return api; }, gte(){ return api; },
      then(resolve){
        if(table === 'scores') resolve({ data: state.scoreRows, error: null });
        else resolve({ data: [], error: null });
      },
    };
    return api;
  }
  const state = { scoreRows: [] };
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

    // --- Caso 1 + 2: cuenta movimientos conocidos (match normalizado),
    // deja afuera WODs benchmark sin grupo ---
    const case1 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      const now = new Date().toISOString();
      state.scoreRows = [
        { name: 'back squat', created_at: now },   // minúscula a propósito -> Piernas (match normalizado)
        { name: 'Back Squat', created_at: now },   // Piernas, de nuevo
        { name: 'Strict Pull-up', created_at: now }, // Espalda
        { name: 'Fran', created_at: now },         // WOD benchmark, sin grupo -> afuera
      ];
      await renderMuscleDistribution({ role: 'athlete' }, 'athlete-1');
      return {
        visible: getComputedStyle(document.getElementById('homeMuscleDistCard')).display !== 'none',
        html: document.getElementById('homeMuscleDistBars').innerHTML,
      };
    });
    assert.ok(case1.visible, 'caso 1: debería mostrarse con movimientos clasificables');
    assert.ok(case1.html.includes('Piernas') && case1.html.includes('>2<'), `caso 1: debería contar 2 en Piernas (match case-insensitive), salió: ${case1.html}`);
    assert.ok(case1.html.includes('Espalda') && case1.html.includes('>1<'), `caso 1: debería contar 1 en Espalda, salió: ${case1.html}`);
    assert.ok(!case1.html.includes('Fran'), 'caso 2: "Fran" no debería aparecer (no mapea a ningún grupo muscular)');

    // --- Caso 3: sin movimientos clasificables, la tarjeta queda oculta ---
    const case3 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      document.getElementById('homeMuscleDistCard').style.display = 'block'; // forzar visible antes, para probar que SÍ la oculta
      state.scoreRows = [{ name: 'Fran', created_at: new Date().toISOString() }]; // solo WODs sin grupo
      await renderMuscleDistribution({ role: 'athlete' }, 'athlete-1');
      return getComputedStyle(document.getElementById('homeMuscleDistCard')).display;
    });
    assert.strictEqual(case3, 'none', 'caso 3: sin movimientos clasificables debería quedar oculta');

    // --- Caso 4: invisible para un coach ---
    const case4 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      document.getElementById('homeMuscleDistCard').style.display = 'block';
      state.scoreRows = [{ name: 'Back Squat', created_at: new Date().toISOString() }];
      await renderMuscleDistribution({ role: 'coach' }, 'coach-1');
      return getComputedStyle(document.getElementById('homeMuscleDistCard')).display;
    });
    assert.strictEqual(case4, 'none', 'caso 4: debería estar oculto para un coach');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — muscle-distribution: el gráfico de distribución muscular del Home cuenta bien los movimientos conocidos, deja afuera los WODs benchmark sin grupo, y queda oculto sin datos o para un coach.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
