'use strict';
// Segunda tanda del pulido visual pedido por Luis ("veamos todas juntas").
// Dos cambios, ambos de alto impacto con bajo riesgo:
//
// 1. ".score-item" se usa en 27+ lugares de la app (historial de RM/Scores/
//    HYROX, ranking, mensajes, pagos, etc.) — un solo cambio de CSS (de
//    línea plana con borde inferior a fila tipo "card" con fondo propio y
//    esquinas redondeadas) sube el nivel visual de casi toda la app de una,
//    sin tocar ninguna función JS. Se testea la clase en sí (no una lista
//    puntual) para no acoplar el test a una sola pantalla.
// 2. "Tu nivel" (percentil de fitness) en Home pasa de un número suelto a
//    la misma familia de anillo (conic-gradient) que ya se usa en Mis
//    Alumnos — mismo componente visual reusado, no uno nuevo por pantalla.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8216;

function buildMockFn(peerScores, peerProfiles){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; }, in(){ return api; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: peerProfiles, error: null });
        if(table === 'scores') return resolve({ data: peerScores, error: null });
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

    // --- 1. .score-item: fila tipo card (fondo propio + esquinas redondeadas),
    //    no la línea plana de antes ---
    const scoreItemStyle = await page.evaluate(() => {
      const el = document.createElement('div');
      el.className = 'score-item';
      document.body.appendChild(el);
      const cs = getComputedStyle(el);
      const result = { borderRadius: cs.borderRadius, background: cs.backgroundColor, flexWrap: cs.flexWrap };
      el.remove();
      return result;
    });
    assert.notStrictEqual(scoreItemStyle.borderRadius, '0px', `caso 1: .score-item debería tener esquinas redondeadas, salió: ${scoreItemStyle.borderRadius}`);
    assert.notStrictEqual(scoreItemStyle.background, 'rgba(0, 0, 0, 0)', 'caso 1: .score-item debería tener un fondo propio, no transparente');
    // Fix (auditoría propia, mismo bug que el desborde real de modo TV):
    // .score-item se usa en 27+ lugares — sin flex-wrap, un nombre o
    // resultado largo se puede salir de pantalla en un teléfono angosto,
    // no solo en modo TV.
    assert.strictEqual(scoreItemStyle.flexWrap, 'wrap', `caso 1: .score-item debería permitir wrap para no desbordar con contenido largo, salió: ${scoreItemStyle.flexWrap}`);

    // --- 2. "Tu nivel" (Home) usa el mismo componente de anillo que Mis Alumnos ---
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });
    const peerProfiles = [
      { id: 'me', full_name: 'Yo', coach_id: 'coach-1' },
      { id: 'p2', full_name: 'Peor', coach_id: 'coach-1' },
      { id: 'p3', full_name: 'Peor2', coach_id: 'coach-1' },
      { id: 'p4', full_name: 'Mejor', coach_id: 'coach-1' },
    ];
    const peerScores = [
      { user_id: 'me', name: 'Fran', score_type: 'time', result: '5:00', created_at: '2026-01-01' },
      { user_id: 'p2', name: 'Fran', score_type: 'time', result: '6:00', created_at: '2026-01-01' },
      { user_id: 'p3', name: 'Fran', score_type: 'time', result: '7:00', created_at: '2026-01-01' },
      { user_id: 'p4', name: 'Fran', score_type: 'time', result: '4:00', created_at: '2026-01-01' },
    ];
    const ringResult = await page.evaluate(async ({ peerScores, peerProfiles }) => {
      sb = window.__buildMock(peerScores, peerProfiles);
      await renderFitnessLevel({ role: 'athlete', coach_id: 'coach-1' }, 'me');
      const ring = document.getElementById('homeFitnessLevelRing');
      return {
        display: document.getElementById('homeFitnessLevelCard').style.display,
        pct: ring ? ring.style.getPropertyValue('--pct') : null,
        numText: document.getElementById('homeFitnessLevelNum').textContent,
        ringClass: ring ? ring.classList.contains('ring-meter') : false,
      };
    }, { peerScores, peerProfiles });
    assert.strictEqual(ringResult.display, 'block', 'caso 2: con datos de pares, la tarjeta de "Tu nivel" debería mostrarse');
    assert.ok(ringResult.ringClass, 'caso 2: "Tu nivel" debería usar la clase .ring-meter (mismo componente que Mis Alumnos)');
    assert.strictEqual(ringResult.pct, ringResult.numText, `caso 2: --pct debería coincidir con el número mostrado, salió pct=${ringResult.pct} num=${ringResult.numText}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — visual-polish-round2: .score-item ahora es una fila tipo card en toda la app, y "Tu nivel" en Home reusa el mismo anillo que Mis Alumnos.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
