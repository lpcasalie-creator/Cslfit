'use strict';
// Séptima de la tercera tanda (segunda ronda de research). Duolingo destaca
// las ligas (ranking entre pares, no contra uno mismo) como motor de
// constancia. "Ranking del grupo" ya existía pero compara RENDIMIENTO en
// un WOD/movimiento puntual (requiere que todos lo hayan hecho) — esta es
// una tarjeta SEPARADA que compara ASISTENCIA (días con actividad en los
// últimos 30 días, mismas 5 tablas que getLastActivityMap): todos los
// alumnos entran, hayan hecho el mismo WOD o no. Cubre:
//
// 1. Ordena a los alumnos por días con actividad, de mayor a menor, con
//    medallas para el top 3.
// 2. Un alumno sin ninguna actividad en la ventana aparece último, con 0d
//    (no se excluye de la lista).
// 3. Sin ningún alumno con actividad, muestra el estado vacío correcto.
// 4. Sin alumnos en el roster, muestra el estado vacío de "sin alumnos".

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8211;

function buildMockFn(athletes, activityByUser){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, in(){ return api; }, gte(){ return api; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: athletes, error: null });
        if(table === 'scores'){
          const rows = [];
          Object.entries(activityByUser||{}).forEach(([userId, dates])=>{
            dates.forEach(d => rows.push({ user_id: userId, created_at: d+'T12:00:00Z' }));
          });
          return resolve({ data: rows, error: null });
        }
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

async function renderWith(page, athletes, activityByUser){
  return page.evaluate(async ({ athletes, activityByUser }) => {
    sb = window.__buildMock(athletes, activityByUser);
    currentUser = { id: 'coach-1' };
    await renderConsistencyLeague();
    return document.getElementById('consistencyLeagueList').innerHTML;
  }, { athletes, activityByUser });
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

    const athletes = [
      { id:'a1', full_name:'Daniel' },
      { id:'a2', full_name:'Camila' },
      { id:'a3', full_name:'Pedro' },
    ];

    // --- 1 + 2. Orden correcto, medallas, y un alumno sin actividad aparece último con 0d ---
    const html1 = await renderWith(page, athletes, {
      a1: ['2026-01-05','2026-01-06','2026-01-07'], // 3 días
      a2: ['2026-01-05','2026-01-06','2026-01-07','2026-01-08','2026-01-09'], // 5 días
      // a3 sin actividad
    });
    const order = ['Camila','Daniel','Pedro'].every((name, i) => {
      const idx = html1.indexOf(name);
      return idx >= 0 && (i===0 || html1.indexOf(['Camila','Daniel','Pedro'][i-1]) < idx);
    });
    assert.ok(order, `caso 1: el orden debería ser Camila (5d) > Daniel (3d) > Pedro (0d), salió: ${html1}`);
    assert.ok(html1.includes('🥇') && html1.includes('Camila'), 'caso 1: Camila (más días) debería tener la medalla de oro');
    assert.ok(html1.includes('Pedro') && html1.includes('0d'), 'caso 2: Pedro sin actividad debería aparecer igual, con 0d');

    // --- 3. Sin ningún alumno con actividad: estado vacío ---
    const html3 = await renderWith(page, athletes, {});
    assert.ok(html3.includes('Sin actividad registrada'), `caso 3: debería mostrar el estado vacío de sin actividad, salió: ${html3}`);

    // --- 4. Sin alumnos en el roster: estado vacío de "sin alumnos" ---
    const html4 = await renderWith(page, [], {});
    assert.ok(html4.includes('Sin alumnos'), `caso 4: debería mostrar el estado vacío de sin alumnos, salió: ${html4}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — consistency-league: la liga de constancia ordena por días de actividad (no rendimiento), incluye a quien no entrenó con 0d, y maneja los estados vacíos.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
