'use strict';
// Octava de la tercera tanda (segunda ronda de research). Wodify destaca el
// "modo TV" para proyectar el WOD/leaderboard en una pantalla del box. CSL-Fit
// programa por programa/alumno, no por clase compartida, así que en vez de
// inventar un concepto nuevo de "WOD único del día", esto reusa TAL CUAL el
// Ranking que ya existe (mismo #rankingMovement/#rankingList/loadRanking) —
// solo cambia el layout a pantalla completa y lo refresca solo. Cubre:
//
// 1. Sin movimiento elegido, "Modo TV" no activa nada (toast, sin cambiar
//    el estado del body).
// 2. Con un movimiento elegido, entra en tv-mode: agrega la clase al body,
//    muestra el nombre del movimiento en el header grande, y arranca un
//    refresco automático.
// 3. exitTvMode() saca la clase y para el refresco automático (no sigue
//    picando sb después de salir).
// 4. loadRanking() sigue funcionando exactamente igual que antes (incluye
//    medallas) — el cambio no le rompió nada a la función que reusa.
// 5 + 6. Fix (reporte real de Luis: "cuando activo modo TV no hay como
//    cerrarlo"): el botón de salir no usaba safe-area-inset-top/right, así
//    que con el topbar oculto quedaba debajo del notch/dynamic island del
//    celular — invisible/imposible de tocar. Y el font-size del leaderboard
//    componía dos em relativos (1.8 × 1.2 ≈ 2.16x), por lo que un nombre o
//    resultado largo se salía de la pantalla sin poder hacer wrap.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8212;

function buildMockFn(scoreRows, callCounterKey){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, in(){ return api; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: [{ id:'a1', full_name:'Daniel' }, { id:'a2', full_name:'Camila' }], error: null });
        if(table === 'scores'){
          window[callCounterKey] = (window[callCounterKey]||0) + 1;
          return resolve({ data: scoreRows, error: null });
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

    const toastSpy = [];
    await page.exposeFunction('__onToast', (msg) => toastSpy.push(msg));
    await page.evaluate(() => { const orig = toast; window.toast = (msg) => { window.__onToast(msg); return orig ? orig(msg) : undefined; }; });

    const scoreRows = [
      { user_id:'a1', name:'Fran', score_type:'time', result:'5:30', created_at:'2026-01-05T10:00:00Z' },
      { user_id:'a2', name:'Fran', score_type:'time', result:'4:50', created_at:'2026-01-05T10:00:00Z' },
    ];

    // --- 1. Sin movimiento elegido: "Modo TV" no activa nada ---
    const r1 = await page.evaluate(async ({ scoreRows }) => {
      sb = window.__buildMock(scoreRows, '__scoresCalls1');
      currentUser = { id: 'coach-1' };
      document.getElementById('rankingMovement').innerHTML = '<option value="">— Elige uno —</option>';
      enterTvMode();
      return { bodyHasClass: document.body.classList.contains('tv-mode') };
    }, { scoreRows });
    assert.strictEqual(r1.bodyHasClass, false, 'caso 1: sin movimiento elegido, no debería entrar en tv-mode');
    await page.waitForTimeout(50);
    assert.ok(toastSpy.length >= 1, 'caso 1: debería avisar con un toast que falta elegir un movimiento');

    // --- 2. Con movimiento elegido: entra en tv-mode, header grande, refresco automático ---
    const r2 = await page.evaluate(async ({ scoreRows }) => {
      sb = window.__buildMock(scoreRows, '__scoresCalls2');
      currentUser = { id: 'coach-1' };
      document.getElementById('rankingMovement').innerHTML = '<option value="Fran" selected>Fran</option>';
      await loadRanking();
      enterTvMode();
      return {
        bodyHasClass: document.body.classList.contains('tv-mode'),
        tvName: document.getElementById('rankingTvMovementName').textContent,
        rankingHtml: document.getElementById('rankingList').innerHTML,
      };
    }, { scoreRows });
    assert.strictEqual(r2.bodyHasClass, true, 'caso 2: con movimiento elegido, debería entrar en tv-mode');
    assert.strictEqual(r2.tvName, 'Fran', 'caso 2: el header grande debería mostrar el nombre del movimiento elegido');
    assert.ok(r2.rankingHtml.includes('Camila') && r2.rankingHtml.includes('🥇'), `caso 2: el leaderboard debería mantener el ranking normal con medallas, salió: ${r2.rankingHtml}`);

    // --- 3. exitTvMode() saca la clase y detiene el refresco automático ---
    const callsBeforeExit = await page.evaluate(() => window.__scoresCalls2);
    await page.evaluate(() => exitTvMode());
    const bodyAfterExit = await page.evaluate(() => document.body.classList.contains('tv-mode'));
    assert.strictEqual(bodyAfterExit, false, 'caso 3: exitTvMode() debería sacar la clase tv-mode del body');
    // Esperar más que el intervalo (15s) sería lento para un test — en vez de
    // eso, confirmamos que el intervalo quedó realmente limpiado (no queda
    // ningún id de interval activo en _tvModeInterval).
    const intervalCleared = await page.evaluate(() => _tvModeInterval === null);
    assert.ok(intervalCleared, 'caso 3: _tvModeInterval debería quedar en null después de salir del modo TV');

    // --- 4. loadRanking() normal (sin tv-mode) sigue intacto ---
    const r4 = await page.evaluate(async ({ scoreRows }) => {
      sb = window.__buildMock(scoreRows, '__scoresCalls4');
      currentUser = { id: 'coach-1' };
      document.getElementById('rankingMovement').innerHTML = '<option value="Fran" selected>Fran</option>';
      await loadRanking();
      return document.getElementById('rankingList').innerHTML;
    }, { scoreRows });
    assert.ok(r4.includes('Camila') && r4.includes('4:50'.replace(':', '')) || r4.includes('4:50'), `caso 4: loadRanking() debería seguir funcionando igual que siempre, salió: ${r4}`);

    // --- 5. #tvExitBtn usa safe-area-inset (no queda tapado por el notch) ---
    const exitBtnCss = await page.evaluate(() => {
      for(const sheet of document.styleSheets){
        let rules;
        try { rules = sheet.cssRules; } catch(e) { continue; }
        for(const rule of rules){
          if(rule.selectorText === '#tvExitBtn') return rule.cssText;
        }
      }
      return null;
    });
    assert.ok(exitBtnCss && exitBtnCss.includes('safe-area-inset-top') && exitBtnCss.includes('safe-area-inset-right'),
      `caso 5: #tvExitBtn debería usar env(safe-area-inset-top/right), salió: ${exitBtnCss}`);

    // --- 6. El leaderboard en tv-mode permite wrap (no se sale de pantalla) ---
    const wrapStyle = await page.evaluate(async ({ scoreRows }) => {
      sb = window.__buildMock(scoreRows, '__scoresCalls6');
      currentUser = { id: 'coach-1' };
      document.getElementById('rankingMovement').innerHTML = '<option value="Fran" selected>Fran</option>';
      await loadRanking();
      enterTvMode();
      const item = document.querySelector('#rankingList .score-item');
      return item ? getComputedStyle(item).flexWrap : null;
    }, { scoreRows });
    assert.strictEqual(wrapStyle, 'wrap', `caso 6: las filas del leaderboard en modo TV deberían poder hacer wrap, salió: ${wrapStyle}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — tv-mode: el modo pantalla TV reusa el ranking existente a pantalla completa, exige elegir un movimiento primero, y limpia su propio intervalo al salir.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
