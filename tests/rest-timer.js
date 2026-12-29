'use strict';
// Pedido de Luis ("buscar mejoras comparándonos con otras apps... visual,
// eficiente y práctica"). El research identificó el rest timer automático
// de Strong (arranca solo al cargar una serie, sin tocar nada) como parte
// del combo que la hace sentir "rápida". Se agrega en RM y en Scores
// (solo para cargas máximas — un WOD con tiempo/rondas ya terminado no
// se "descansa" después), reusando fmt()/timerAlert() del Timer
// principal. Cubre:
//
// 1. startRestTimer cuenta regresiva real hasta 0, muestra la tarjeta
//    correcta, y al llegar a 0 la oculta sola y dispara timerAlert().
// 2. skipRestTimer la oculta antes de tiempo (sin esperar a que termine).
// 3. Guardar un RM dispara el timer de descanso (startRestTimer('rm')).
// 4. Guardar un score de carga máxima (score_type:'load') dispara el
//    timer; un score de tiempo/rondas NO lo dispara (no tiene sentido
//    "descansar" después de un WOD ya terminado).
// 5. Solo corre uno a la vez: arrancar uno nuevo oculta cualquier otro
//    que ya estuviera corriendo (no hay dos descansos en paralelo).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8197;

function buildMockFn(){
  function chain(){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){ resolve({ data: [], error: null }); },
    };
    return api;
  }
  return { from: () => chain() };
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
    await page.evaluate(() => {
      sb = window.__buildMock();
      currentUser = { id: 'athlete-1' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      window.__alertCalls = 0;
      const _orig = window.timerAlert;
      window.timerAlert = function(){ window.__alertCalls++; return _orig(); };
    });

    // --- Caso 1: cuenta regresiva real hasta 0, oculta sola, dispara timerAlert ---
    const antesDeArrancar = await page.evaluate(() => {
      startRestTimer('rm', 2); // duración corta a propósito, para no esperar 90s reales en el test
      return getComputedStyle(document.getElementById('rmRestTimerCard')).display;
    });
    assert.strictEqual(antesDeArrancar, 'block', 'caso 1: debería mostrar la tarjeta de descanso al arrancar');
    await page.waitForTimeout(2600);
    const despuesDeTerminar = await page.evaluate(() => ({
      display: getComputedStyle(document.getElementById('rmRestTimerCard')).display,
      alertCalls: window.__alertCalls,
    }));
    assert.strictEqual(despuesDeTerminar.display, 'none', 'caso 1: debería ocultarse sola al llegar a 0');
    assert.strictEqual(despuesDeTerminar.alertCalls, 1, 'caso 1: debería disparar timerAlert() una vez al terminar');

    // --- Caso 2: skipRestTimer oculta antes de tiempo ---
    const caso2 = await page.evaluate(async () => {
      window.__alertCalls = 0;
      startRestTimer('rm', 90);
      const mientrasCorre = getComputedStyle(document.getElementById('rmRestTimerCard')).display;
      skipRestTimer();
      return { mientrasCorre, trasSaltar: getComputedStyle(document.getElementById('rmRestTimerCard')).display, alertCalls: window.__alertCalls };
    });
    assert.strictEqual(caso2.mientrasCorre, 'block', 'caso 2: debería estar visible mientras corre');
    assert.strictEqual(caso2.trasSaltar, 'none', 'caso 2: "Saltar" debería ocultarla de inmediato');
    assert.strictEqual(caso2.alertCalls, 0, 'caso 2: saltar no debería disparar el aviso de "terminado"');

    // --- Caso 5: solo corre uno a la vez ---
    const caso5 = await page.evaluate(() => {
      startRestTimer('rm', 90);
      startRestTimer('score', 90); // arranca uno nuevo en Scores
      const resultado = {
        rm: getComputedStyle(document.getElementById('rmRestTimerCard')).display,
        score: getComputedStyle(document.getElementById('scoreRestTimerCard')).display,
      };
      skipRestTimer(); // limpieza para no dejar un interval corriendo entre casos
      return resultado;
    });
    assert.strictEqual(caso5.rm, 'none', 'caso 5: arrancar uno nuevo debería ocultar el anterior (RM)');
    assert.strictEqual(caso5.score, 'block', 'caso 5: el nuevo (Scores) debería quedar visible');

    // --- Caso 3: guardar un RM dispara el timer de descanso ---
    const caso3 = await page.evaluate(async () => {
      skipRestTimer();
      window.__restTimerCalls = [];
      const _orig = window.startRestTimer;
      window.startRestTimer = function(key, seconds){ window.__restTimerCalls.push(key); return _orig(key, seconds); };
      showView('rm');
      await new Promise(r => setTimeout(r, 150));
      document.getElementById('rmMovement').value = 'Back Squat';
      currentWeightUnit = 'kg';
      lastRM = 100;
      await saveRM(document.querySelector('button[onclick="saveRM(this)"]'));
      const resultado = window.__restTimerCalls.slice();
      skipRestTimer();
      window.startRestTimer = _orig;
      return resultado;
    });
    assert.deepStrictEqual(caso3, ['rm'], 'caso 3: guardar un RM debería disparar startRestTimer("rm")');

    // --- Caso 4: guardar un score de carga máxima dispara el timer; uno de tiempo, no ---
    const caso4 = await page.evaluate(async () => {
      showView('scores');
      await new Promise(r => setTimeout(r, 150));
      window.__restTimerCalls = [];
      const _orig = window.startRestTimer;
      window.startRestTimer = function(key, seconds){ window.__restTimerCalls.push(key); return _orig(key, seconds); };

      // 4a: carga máxima (load) -- sí dispara
      document.getElementById('scoreCategory').value = 'custom';
      document.getElementById('scoreName').value = 'Deadlift';
      document.getElementById('scoreTypeSelect').value = 'load';
      document.getElementById('scoreResult').value = '180';
      await saveScore(document.querySelector('button[onclick="saveScore(this)"]'));
      const tras4a = window.__restTimerCalls.slice();
      skipRestTimer();

      // 4b: tiempo (WOD ya terminado) -- no dispara
      window.__restTimerCalls = [];
      document.getElementById('scoreName').value = 'Fran';
      document.getElementById('scoreTypeSelect').value = 'time';
      document.getElementById('scoreResult').value = '4:30';
      await saveScore(document.querySelector('button[onclick="saveScore(this)"]'));
      const tras4b = window.__restTimerCalls.slice();

      window.startRestTimer = _orig;
      return { tras4a, tras4b };
    });
    assert.deepStrictEqual(caso4.tras4a, ['score'], 'caso 4a: guardar un score de carga (load) debería disparar startRestTimer("score")');
    assert.deepStrictEqual(caso4.tras4b, [], 'caso 4b: guardar un score de tiempo no debería disparar el timer de descanso');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — rest-timer: el timer de descanso arranca solo al guardar un RM o una carga máxima en Scores, cuenta regresiva real, se puede saltar, y solo corre uno a la vez.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
