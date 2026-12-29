'use strict';
// Primera de la tercera tanda (segunda ronda de research: Whoop/Oura,
// TrainingPeaks/Final Surge, Wodify, Fitbod/Freeletics, gamificación tipo
// Duolingo). Whoop/Oura destacan presentar el readiness como un círculo
// grande de color (semáforo) con un mensaje accionable, en vez de solo
// texto — CSL-Fit ya tenía el dato y el ajuste automático de volumen
// (readiness_checkins, _isLowReadiness), solo faltaba la presentación.
// El corte rojo sigue siendo EXACTAMENTE _isLowReadiness (mismo criterio
// que ya dispara el ajuste real de volumen) — el corte verde/ámbar es
// puramente visual, no toca ningún ajuste. Cubre:
//
// 1. Readiness baja (según _isLowReadiness) muestra el círculo rojo con
//    el mensaje de ajuste de volumen.
// 2. Readiness normal pero no excelente (2.5 < score < 4) muestra ámbar.
// 3. Readiness alta (score >= 4) muestra verde.
// 4. Molestia articular fuerza rojo aunque sleep/fatigue den un score
//    alto (mismo criterio OR de _isLowReadiness).
// 5. Sin check-in de hoy, el formulario sigue visible y el resultado
//    queda vacío (no rompe el flujo existente).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8205;

async function setReadinessAndRender(page, readiness){
  return page.evaluate((r) => {
    _todayReadiness = r;
    renderReadinessUI();
    const result = document.getElementById('readinessResult');
    return {
      formDisplay: document.getElementById('readinessForm').style.display,
      circleClass: result.querySelector('.readiness-circle') ? result.querySelector('.readiness-circle').className : null,
      html: result.innerHTML,
    };
  }, readiness);
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.evaluate(() => {
      function chain(){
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
          then(resolve){ resolve({ data: [], error: null }); },
        };
        return api;
      }
      sb = { from: () => chain() };
      currentUser = { id: 'athlete-1' };
      showView('wod');
    });
    await page.waitForTimeout(150);

    // --- 1. Readiness baja: círculo rojo, mensaje de ajuste ---
    const r1 = await setReadinessAndRender(page, { sleep_quality: 2, fatigue: 2, joint_discomfort: false });
    assert.ok(r1.circleClass && r1.circleClass.includes('rojo'), `caso 1: debería ser rojo, salió: ${r1.circleClass}`);
    assert.ok(r1.html.includes('bajamos el volumen'), 'caso 1: debería mostrar el mensaje de ajuste de volumen');
    assert.strictEqual(r1.formDisplay, 'none', 'caso 1: el formulario debería ocultarse tras registrar');

    // --- 2. Readiness normal (score entre 2.5 y 4): ámbar ---
    const r2 = await setReadinessAndRender(page, { sleep_quality: 3, fatigue: 3, joint_discomfort: false });
    assert.ok(r2.circleClass && r2.circleClass.includes('ambar'), `caso 2: debería ser ámbar, salió: ${r2.circleClass}`);
    assert.ok(r2.html.includes('sin ajustes'), 'caso 2: debería mostrar el mensaje de "sin ajustes"');

    // --- 3. Readiness alta (score >= 4): verde ---
    const r3 = await setReadinessAndRender(page, { sleep_quality: 5, fatigue: 4, joint_discomfort: false });
    assert.ok(r3.circleClass && r3.circleClass.includes('verde'), `caso 3: debería ser verde, salió: ${r3.circleClass}`);
    assert.ok(r3.html.includes('con todo'), 'caso 3: debería mostrar el mensaje de "con todo"');

    // --- 4. Molestia articular fuerza rojo aunque sleep/fatiga den alto ---
    const r4 = await setReadinessAndRender(page, { sleep_quality: 5, fatigue: 5, joint_discomfort: true });
    assert.ok(r4.circleClass && r4.circleClass.includes('rojo'), `caso 4: molestia articular debería forzar rojo, salió: ${r4.circleClass}`);

    // --- 5. Sin check-in de hoy: formulario visible, resultado vacío ---
    const r5 = await setReadinessAndRender(page, null);
    assert.strictEqual(r5.formDisplay, 'block', 'caso 5: sin check-in el formulario debería seguir visible');
    assert.strictEqual(r5.html, '', 'caso 5: sin check-in el resultado debería quedar vacío');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — readiness-semaphore: el círculo de readiness usa el mismo criterio _isLowReadiness para el tier rojo (ajuste real de volumen), suma ámbar/verde puramente visuales, y respeta el flujo de formulario existente.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
