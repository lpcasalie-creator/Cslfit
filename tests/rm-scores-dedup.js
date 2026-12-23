'use strict';
// Luis notó, mirando la app en el celular: "¿RM y Scores no hacen casi lo
// mismo?" — cierto para un caso puntual: una carga máxima (score_type==='load',
// ej. "Back Squat") quedaba graficada en el gráfico de Progreso de LAS DOS
// pestañas (RM y Scores), mismo dato, mismo gráfico, sin ninguna diferencia —
// confuso sobre dónde mirar la evolución real. Se decidió NO fusionar las
// pestañas (RM vive de sus calculadoras — % sobre 1RM, discos — que no
// tienen sentido en el formulario general de Scores; Scores cubre tiempo/
// rondas+reps que RM no maneja), sino deduplicar solo el gráfico: una carga
// máxima se grafica SOLO en RM de ahora en más. Cubre:
//
// 1. populateScoreChartMovements() ya no ofrece como opción un movimiento
//    que solo tiene entradas de tipo 'load' — ese vive en RM.
// 2. Un movimiento con entradas MIXTAS (alguna 'time'/'rounds_reps' más
//    alguna 'load' vieja bajo el mismo nombre) sigue apareciendo (tiene
//    datos graficables no-load), pero drawScoreChart() descarta los puntos
//    'load' al graficar — no mezcla dos tipos de resultado en una sola línea.
// 3. El historial de Scores muestra un link "Ver en Mis Máximos" solo en
//    las filas de tipo 'load' — conecta las dos vistas en vez de duplicar.
// 4. RM no se tocó: su propio historial/gráfico de cargas sigue mostrando
//    exactamente lo mismo que antes.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8179;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    // Caso 1 + 2: selector de Progreso en Scores.
    const case1 = await page.evaluate(() => {
      currentUser = { id: 'athlete-1' };
      _scoresCache = [
        { id:'s1', name:'Back Squat', score_type:'load', result:'140', created_at:'2026-01-01' },
        { id:'s2', name:'Fran', score_type:'time', result:'4:30', created_at:'2026-01-02' },
        // "Snatch" mezclado: una entrada vieja de tipo load, y una más
        // reciente registrada (mal) como rounds_reps — igual tiene que
        // aparecer en la lista (no es 100% load), pero el gráfico no debe
        // graficar el punto 'load'.
        { id:'s3', name:'Snatch', score_type:'load', result:'80', created_at:'2026-01-03' },
        { id:'s4', name:'Snatch', score_type:'time', result:'0:45', created_at:'2026-01-04' },
      ];
      populateScoreChartMovements();
      const options = [...document.getElementById('scoreChartMovement').options].map(o=>o.value);
      document.getElementById('scoreChartMovement').value = 'Snatch';
      drawScoreChart();
      const summary = document.getElementById('scoreChartSummary').textContent;
      return { options, summary };
    });
    assert.ok(!case1.options.includes('Back Squat'), '"Back Squat" es 100% load — no debería ofrecerse en el Progreso de Scores (ya vive en RM)');
    assert.ok(case1.options.includes('Fran'), '"Fran" (time) sí tiene que seguir apareciendo en Scores');
    assert.ok(case1.options.includes('Snatch'), '"Snatch" tiene una entrada no-load (time) — tiene que seguir apareciendo');
    // Con un solo punto graficable (el 'time'), no hay "2 registros" en el resumen.
    assert.ok(!/2 registros/.test(case1.summary), `Con el punto 'load' descartado, Snatch debería graficar un solo punto, salió resumen: "${case1.summary}"`);

    // Caso 3: link "Ver en Mis Máximos" solo en las filas de tipo load.
    const case2 = await page.evaluate(() => {
      const sb_backup = typeof sb !== 'undefined' ? sb : null;
      sb = {
        from: (table) => ({
          select(){ return this; }, eq(){ return this; }, order(){ return this; },
          then(resolve){
            if(table === 'scores') resolve({ data: [
              { id:'s1', name:'Back Squat', score_type:'load', result:'140', category:'custom', created_at:'2026-01-01' },
              { id:'s2', name:'Fran', score_type:'time', result:'4:30', category:'girls', created_at:'2026-01-02' },
            ], error: null });
            else resolve({ data: [], error: null });
          },
        }),
      };
      document.getElementById('scoreFilter') && (document.getElementById('scoreFilter').value = 'all');
      return renderScores().then(() => {
        window.__sb_backup = sb_backup;
        const html = document.getElementById('scoreList').innerHTML;
        return {
          hasLinkForLoad: /Back Squat[\s\S]*?Ver en Mis Máximos/.test(html),
          noLinkForTime: !/Fran[\s\S]*?Ver en Mis Máximos/.test(html),
        };
      });
    });
    assert.ok(case2.hasLinkForLoad, 'La fila de "Back Squat" (load) debería tener el link "Ver en Mis Máximos"');
    assert.ok(case2.noLinkForTime, 'La fila de "Fran" (time) NO debería tener ese link — no aplica');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — rm-scores-dedup: el gráfico de Progreso de cargas máximas ya no se duplica entre RM y Scores, y el historial de Scores conecta a RM en vez de repetir el dato.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
