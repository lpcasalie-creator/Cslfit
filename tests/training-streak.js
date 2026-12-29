'use strict';
// Mejora chica de experiencia del alumno (racha de entrenamiento): un
// contador de días seguidos con actividad registrada, visible en el Home.
// Mismo criterio de "actividad" que ya usa getLastActivityMap (Mis
// Alumnos) — 5 tablas, mismos campos de fecha — pero acá hace falta el
// historial completo de fechas, no solo la más reciente. Cubre:
//
// 1. _computeStreakDays(): cuenta días consecutivos terminando hoy; si hoy
//    todavía no tiene actividad, arranca a contar desde ayer (no se "rompe"
//    la racha apenas se abre la app sin haber cargado nada todavía); un
//    hueco de un día corta la cuenta ahí.
// 2. renderStreak(): oculto para un coach (esto es solo para alumnos);
//    oculto con menos de 2 días seguidos (1 día no se siente "racha"
//    todavía); visible con el texto correcto a partir de 2.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8188;

function localDateStrNDaysAgo(n){
  const d = new Date(); d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function buildMockFn(activityByTable){
  function chain(table){
    const rows = activityByTable[table] || [];
    const api = {
      select(){ return api; }, eq(){ return api; }, gte(){ return api; },
      then(resolve){ resolve({ data: rows, error: null }); },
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
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    // --- 1a. _computeStreakDays(): racha de 3 días, incluyendo hoy ---
    const caso1a = await page.evaluate((hoy) => {
      const dates = new Set([hoy[0], hoy[1], hoy[2]]);
      return _computeStreakDays(dates);
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1), localDateStrNDaysAgo(2)]);
    assert.strictEqual(caso1a, 3, 'Con actividad hoy, ayer y anteayer, la racha debería ser 3');

    // --- 1b. Hoy sin actividad todavía, pero ayer y anteayer sí -> cuenta desde ayer ---
    const caso1b = await page.evaluate((dias) => {
      const dates = new Set([dias[0], dias[1]]);
      return _computeStreakDays(dates);
    }, [localDateStrNDaysAgo(1), localDateStrNDaysAgo(2)]);
    assert.strictEqual(caso1b, 2, 'Sin actividad hoy pero sí ayer/anteayer, la racha no debería "romperse" todavía (debería dar 2)');

    // --- 1c. Un hueco corta la cuenta ahí ---
    const caso1c = await page.evaluate((dias) => {
      const dates = new Set([dias[0], dias[1], dias[3]]); // falta el día -2
      return _computeStreakDays(dates);
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1), localDateStrNDaysAgo(3)]);
    assert.strictEqual(caso1c, 2, 'Un hueco (sin actividad hace 2 días) debería cortar la racha ahí, dando 2');

    // --- 1d. Sin actividad hoy NI ayer -> racha 0 ---
    const caso1d = await page.evaluate((dias) => {
      const dates = new Set([dias[0]]); // solo hace 5 días
      return _computeStreakDays(dates);
    }, [localDateStrNDaysAgo(5)]);
    assert.strictEqual(caso1d, 0, 'Sin actividad hoy ni ayer, la racha debería ser 0');

    // --- 2a. renderStreak(): oculto para un coach ---
    await page.addInitScript(buildMockFn.toString() + '\nwindow.__buildMock = buildMockFn;');
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
    const caso2a = await page.evaluate(async (hoy) => {
      sb = window.__buildMock({ scores: [{ created_at: hoy + 'T10:00:00Z' }] });
      await renderStreak({ role: 'coach' }, 'user-1');
      return getComputedStyle(document.getElementById('homeStreak')).display;
    }, localDateStrNDaysAgo(0));
    assert.strictEqual(caso2a, 'none', 'Para un coach, la racha no debería mostrarse');

    // --- 2b. renderStreak(): con solo 1 día, queda oculto ---
    const caso2b = await page.evaluate(async (hoy) => {
      sb = window.__buildMock({ scores: [{ created_at: hoy + 'T10:00:00Z' }] });
      await renderStreak({ role: 'athlete' }, 'user-1');
      return getComputedStyle(document.getElementById('homeStreak')).display;
    }, localDateStrNDaysAgo(0));
    assert.strictEqual(caso2b, 'none', 'Con solo 1 día de actividad, todavía no debería mostrarse (no se siente "racha")');

    // --- 2c. renderStreak(): con 4 días seguidos, muestra el texto correcto ---
    const caso2c = await page.evaluate(async (dias) => {
      sb = window.__buildMock({
        scores: [{ created_at: dias[0] + 'T10:00:00Z' }, { created_at: dias[1] + 'T10:00:00Z' }],
        body_entries: [{ created_at: dias[2] + 'T10:00:00Z' }],
        hyrox_results: [{ created_at: dias[3] + 'T10:00:00Z' }],
      });
      await renderStreak({ role: 'athlete' }, 'user-1');
      return { display: getComputedStyle(document.getElementById('homeStreak')).display, texto: document.getElementById('homeStreak').textContent };
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1), localDateStrNDaysAgo(2), localDateStrNDaysAgo(3)]);
    assert.strictEqual(caso2c.display, 'block', 'Con 4 días seguidos (repartidos en distintas tablas) debería mostrarse');
    assert.ok(/4 días seguidos/.test(caso2c.texto), `Debería decir "4 días seguidos", salió: "${caso2c.texto}"`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — training-streak: cuenta días consecutivos de actividad (sin romperse si hoy todavía no se cargó nada), y solo se muestra a un alumno a partir de 2 días seguidos.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
