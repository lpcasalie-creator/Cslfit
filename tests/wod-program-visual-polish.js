'use strict';
// Cuarta tanda del pulido visual ("Siempre busca que mejorar" — Luis).
// Vuelve al pedido original ("...peogramaciones...") que todavía no se
// había tocado: la vista de "Tu programa" en WOD, donde el alumno ve el
// día de hoy (Fuerza/Skills/WOD). Antes eran solo un label + texto suelto
// — ahora cada bloque es una mini-card con ícono, mismo criterio que
// .score-item/.athlete-card del resto del pulido. También el historial de
// CrossFit (antes línea plana con borde inferior) pasa a usar .score-item,
// como ya tiene el resto de los historiales de la app. Cubre:
//
// 1. Cada bloque con contenido (Fuerza/Skills/WOD) se ve como card con su
//    ícono — no como el label + texto suelto de antes.
// 2. El texto del bloque sigue escapado igual que siempre (sin esto, un
//    "<script>" en el programa se ejecutaría).
// 3. Un día de descanso sigue mostrando "Descanso", sin bloques vacíos.
// 4. El historial de CrossFit usa la clase .score-item (consistencia con
//    el resto de los historiales de la app).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8218;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);

    // --- 1 + 2: bloques con contenido se ven como card con ícono, texto
    // sigue escapado ---
    const dayWithContent = { fuerza: 'Back Squat 5x3 @80%', skills: 'Handstand hold 3x30"', wod: '<script>alert(1)</script> 21-15-9' };
    const html1 = await page.evaluate((dayContent) => {
      cachedAssignment = {
        program: { name: 'Ciclo Test', weeks: 4, data: [new Array(7).fill(dayContent)] },
        start_date: new Date().toISOString().slice(0,10),
      };
      renderActiveProgramCard();
      return document.getElementById('progDayDetail').innerHTML;
    }, dayWithContent);
    assert.ok(html1.includes('🏋️') && html1.includes('Fuerza'), `caso 1: el bloque Fuerza debería tener su ícono, salió: ${html1}`);
    assert.ok(html1.includes('🤸') && html1.includes('Skills'), `caso 1: el bloque Skills debería tener su ícono, salió: ${html1}`);
    assert.ok(html1.includes('🔥') && html1.includes('WOD'), `caso 1: el bloque WOD debería tener su ícono, salió: ${html1}`);
    assert.ok(html1.includes('Back Squat 5x3 @80%'), 'caso 1: el contenido de Fuerza debería mostrarse');
    assert.ok(!html1.includes('<script>alert'), `caso 2: el contenido del día debería seguir escapado (sin <script> crudo), salió: ${html1}`);
    assert.ok(html1.includes('&lt;script&gt;'), 'caso 2: el "<script>" del WOD debería aparecer escapado como texto');

    // --- 3: día de descanso ---
    const html3 = await page.evaluate(() => {
      cachedAssignment = {
        program: { name: 'Ciclo Test', weeks: 4, data: [new Array(7).fill({ fuerza:'', skills:'', wod:'' })] },
        start_date: new Date().toISOString().slice(0,10),
      };
      renderActiveProgramCard();
      return document.getElementById('progDayDetail').innerHTML;
    });
    assert.ok(html3.includes('Descanso'), `caso 3: un día vacío debería mostrar "Descanso", salió: ${html3}`);
    assert.ok(!html3.includes('🏋️') && !html3.includes('🤸') && !html3.includes('🔥'), 'caso 3: un día de descanso no debería mostrar ningún bloque con ícono');

    // --- 4: historial de CrossFit usa .score-item ---
    const html4 = await page.evaluate(async () => {
      sb = { from: () => ({
        select(){ return this; }, eq(){ return this; }, order(){ return this; },
        then(resolve){ resolve({ data: [{ week:1, day:0, result:{ rounds:5, extraReps:3, rpe:8 } }], error: null }); },
      }) };
      currentUser = { id: 'me' };
      await renderCrossfitHistory();
      return document.getElementById('crossfitHistoryList').innerHTML;
    });
    assert.ok(html4.includes('class="score-item"'), `caso 4: el historial de CrossFit debería usar .score-item, salió: ${html4}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — wod-program-visual-polish: los bloques de Fuerza/Skills/WOD del día se ven como card con ícono (texto sigue escapado), el descanso se sigue mostrando igual, y el historial de CrossFit ahora usa .score-item.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
