'use strict';
// Pedido de Luis ("mejoras chicas de experiencia del alumno"): la racha
// (homeStreak) ya muestra un número, pero no hay forma de ver DE UN
// VISTAZO qué días del mes se entrenó — para eso, un calendario de
// actividad (heatmap simple) en el Home, reusando la misma definición de
// "actividad" que getLastActivityMap/getRecentActivityDates (una sola
// fuente de verdad en toda la app, no una segunda noción de "actividad").
// Cubre:
//
// 1. Marca como "active" (clase CSS) los días del mes actual con
//    actividad registrada, y dejar sin marcar los que no tienen.
// 2. El día de hoy se marca con la clase "today" además de "active" si
//    corresponde (no se pisan: un día puede ser ambas cosas).
// 3. La semana se alinea arrancando en lunes (primera celda vacía
//    corresponde a los días de la semana anterior, antes del día 1).
// 4. Invisible para un coach (mismo criterio que homeStreak/
//    homeShareWeekBtn: esto es una mejora de experiencia del alumno).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8195;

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

    // --- Caso 1 + 2 + 3: marca días activos, hoy, y alinea desde lunes ---
    const result = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      const today = new Date();
      const activeDays = [1, 3]; // días fijos del mes, no relativos a "hoy" (evita flakiness si hoy es día 1,2,3)
      state.scoreRows = activeDays.map(d => ({
        created_at: new Date(today.getFullYear(), today.getMonth(), d, 10).toISOString(),
      }));
      await renderActivityCalendar({ role: 'athlete' }, 'athlete-1');
      const days = Array.from(document.querySelectorAll('#homeActivityCal .day:not(.empty)'));
      const emptyCount = document.querySelectorAll('#homeActivityCal .day.empty').length;
      const firstDow = (new Date(today.getFullYear(), today.getMonth(), 1).getDay() + 6) % 7;
      const activeNums = days.filter(d => d.classList.contains('active')).map(d => parseInt(d.textContent, 10));
      const todayCell = days.find(d => d.classList.contains('today'));
      return {
        activeNums,
        emptyCount,
        expectedFirstDow: firstDow,
        todayNum: todayCell ? parseInt(todayCell.textContent, 10) : null,
        todayIsActive: todayCell ? todayCell.classList.contains('active') : null,
        totalDayCells: days.length,
        daysInMonth: new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate(),
      };
    });
    assert.deepStrictEqual(result.activeNums.sort((a,b)=>a-b), [1, 3], 'caso 1: debería marcar como activos solo los días 1 y 3');
    assert.strictEqual(result.emptyCount, result.expectedFirstDow, 'caso 3: la cantidad de celdas vacías iniciales debería alinear el día 1 con su día de la semana (lunes=0)');
    assert.strictEqual(result.totalDayCells, result.daysInMonth, 'debería haber una celda por cada día del mes');
    assert.ok(result.todayNum !== null, 'caso 2: debería marcar el día de hoy con la clase "today"');

    // --- Caso 2b: hoy también activo si hay actividad registrada hoy ---
    const case2b = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      const today = new Date();
      state.scoreRows = [{ created_at: today.toISOString() }];
      await renderActivityCalendar({ role: 'athlete' }, 'athlete-1');
      const todayCell = document.querySelector('#homeActivityCal .day.today');
      return todayCell ? todayCell.classList.contains('active') : null;
    });
    assert.strictEqual(case2b, true, 'caso 2b: "today" y "active" deberían poder coexistir en la misma celda sin pisarse');

    // --- Caso 4: invisible para un coach ---
    const case4 = await page.evaluate(async () => {
      const { mock } = window.__buildMock();
      sb = mock;
      document.getElementById('homeActivityCalCard').style.display = 'block'; // forzar visible antes, para probar que SÍ lo oculta
      await renderActivityCalendar({ role: 'coach' }, 'coach-1');
      return getComputedStyle(document.getElementById('homeActivityCalCard')).display;
    });
    assert.strictEqual(case4, 'none', 'caso 4: el calendario de actividad debería estar oculto para un coach');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — activity-calendar: el calendario de actividad del Home marca bien los días con actividad, resalta hoy, alinea la semana desde lunes, y queda oculto para un coach.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
