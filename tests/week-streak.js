'use strict';
// Pedido de Luis ("buscar mejoras comparándonos con otras apps... visual,
// eficiente y práctica"). El research sobre Hevy sugiere que una racha
// SEMANAL es psicológicamente más sostenible para entrenamiento de fuerza
// que una racha diaria estricta — se agrega como complemento de
// homeStreak (racha diaria), no como reemplazo. Una semana "activa" es
// la que tiene al menos 2 días con actividad (mismo umbral que ya usa
// homeStreak). Cubre:
//
// 1. Semanas consecutivas con >=2 días de actividad cada una cuentan
//    como racha.
// 2. Una semana con menos de 2 días corta la racha (no cuenta como
//    "activa").
// 3. La semana en curso (todavía sin terminar) nunca rompe la racha
//    mientras no haya terminado, aunque todavía no llegue al umbral —
//    mismo "perdón" que ya usa la racha diaria.
// 4. Invisible para un coach, y oculta con menos de 2 semanas seguidas
//    (no se siente una "racha" todavía).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8198;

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

    // --- Caso 1 + 3: 3 semanas consecutivas con 2+ días activan la racha,
    // incluida la semana en curso con actividad ya cargada ---
    const case1 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      const thisMonday = new Date(); thisMonday.setDate(thisMonday.getDate() - (thisMonday.getDay()+6)%7); thisMonday.setHours(0,0,0,0);
      const rows = [];
      // 3 semanas hacia atrás (semana en curso, -1, -2), cada una con 2 días de actividad
      for(let w=0; w<3; w++){
        for(let d=0; d<2; d++){
          const dt = new Date(thisMonday); dt.setDate(dt.getDate() - 7*w + d);
          rows.push({ created_at: dt.toISOString() });
        }
      }
      state.scoreRows = rows;
      await renderWeekStreak({ role: 'athlete' }, 'athlete-1');
      return {
        text: document.getElementById('homeWeekStreak').textContent,
        visible: getComputedStyle(document.getElementById('homeWeekStreak')).display !== 'none',
      };
    });
    assert.ok(case1.visible, 'caso 1: debería mostrarse con 3 semanas seguidas activas');
    assert.ok(case1.text.includes('3'), `caso 1: debería contar 3 semanas, salió "${case1.text}"`);

    // --- Caso 2: una semana con menos de 2 días corta la racha ---
    const case2 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      const thisMonday = new Date(); thisMonday.setDate(thisMonday.getDate() - (thisMonday.getDay()+6)%7); thisMonday.setHours(0,0,0,0);
      const rows = [];
      // semana en curso: 2 días (activa) — semana -1: 1 solo día (NO activa, corta la racha) — semana -2: 2 días (no debería contar, ya cortada)
      [0,1].forEach(d=>{ const dt=new Date(thisMonday); dt.setDate(dt.getDate()+d); rows.push({created_at: dt.toISOString()}); });
      { const dt=new Date(thisMonday); dt.setDate(dt.getDate()-7); rows.push({created_at: dt.toISOString()}); } // semana -1: solo 1 día
      [0,1].forEach(d=>{ const dt=new Date(thisMonday); dt.setDate(dt.getDate()-14+d); rows.push({created_at: dt.toISOString()}); });
      state.scoreRows = rows;
      // _computeWeekStreak directo (no vía renderWeekStreak): con 1 sola
      // semana activa, el widget queda oculto (umbral >=2, ver caso 4b) y
      // no actualiza el texto — acá interesa el número real, no el DOM.
      const dates = await getRecentActivityDates('athlete-1', 120);
      return _computeWeekStreak(dates);
    });
    assert.strictEqual(case2, 1, `caso 2: la racha debería cortarse en 1 semana (solo la en curso), salió ${case2}`);

    // --- Caso 3b: la semana en curso sin llegar al umbral todavía no rompe nada ---
    const case3b = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      const thisMonday = new Date(); thisMonday.setDate(thisMonday.getDate() - (thisMonday.getDay()+6)%7); thisMonday.setHours(0,0,0,0);
      const rows = [];
      // semana en curso: 0 días todavía (recién arrancó la semana) — semana -1 y -2: 2 días cada una (activas)
      [0,1].forEach(w=>{
        [0,1].forEach(d=>{ const dt=new Date(thisMonday); dt.setDate(dt.getDate()-7*(w+1)+d); rows.push({created_at: dt.toISOString()}); });
      });
      state.scoreRows = rows;
      await renderWeekStreak({ role: 'athlete' }, 'athlete-1');
      return document.getElementById('homeWeekStreak').textContent;
    });
    assert.ok(case3b.includes('2'), `caso 3b: la semana en curso sin actividad todavía no debería cortar la racha de las 2 semanas anteriores, salió "${case3b}"`);

    // --- Caso 4: invisible para un coach, y oculta con menos de 2 semanas ---
    const case4a = await page.evaluate(async () => {
      const { mock } = window.__buildMock();
      sb = mock;
      document.getElementById('homeWeekStreak').style.display = 'block';
      await renderWeekStreak({ role: 'coach' }, 'coach-1');
      return getComputedStyle(document.getElementById('homeWeekStreak')).display;
    });
    assert.strictEqual(case4a, 'none', 'caso 4a: debería estar oculta para un coach');

    const case4b = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      state.scoreRows = []; // sin actividad -> 0 semanas
      await renderWeekStreak({ role: 'athlete' }, 'athlete-1');
      return getComputedStyle(document.getElementById('homeWeekStreak')).display;
    });
    assert.strictEqual(case4b, 'none', 'caso 4b: debería estar oculta con menos de 2 semanas seguidas');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — week-streak: la racha semanal cuenta semanas con 2+ días de actividad, perdona la semana en curso sin terminar, y queda oculta para un coach o con menos de 2 semanas.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
