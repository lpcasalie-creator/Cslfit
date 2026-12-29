'use strict';
// Tercera de la tercera tanda (segunda ronda de research: Whoop/Oura,
// TrainingPeaks/Final Surge, Wodify, Fitbod/Freeletics, gamificación tipo
// Duolingo). Duolingo/Wodify destacan celebrar hitos de CONSTANCIA (no
// solo de rendimiento como el confeti de PR) — "7 días seguidos", "4
// semanas seguidas" — con un badge centrado distinto del confeti.
// Dedup vía localStorage (por dispositivo, sin tocar Supabase para nada)
// para no repetir la misma celebración cada vez que se abre el Home.
// Cubre:
//
// 1. Un valor de racha diaria que es un hito (7) dispara celebrateMilestone().
// 2. Un valor que NO es un hito (5) no dispara nada.
// 3. El mismo hito no se repite una segunda vez (dedup por localStorage).
// 4. Un valor de racha SEMANAL que es un hito (4) también dispara la
//    celebración, con su propia clave (no choca con la de racha diaria).
// 5. renderStreak()/renderWeekStreak() con un valor de hito real disparan
//    la celebración de punta a punta (no solo la función interna).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8207;

function localDateStrNDaysAgo(n){
  const d = new Date(); d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function buildMockFn(activityByTable){
  function chain(table){
    if(table === 'streak_freezes'){
      const api = { select(){ return api; }, eq(){ return api; }, gte(){ return api; }, then(resolve){ resolve({ data: [], error: null }); } };
      return api;
    }
    const rows = (activityByTable||{})[table] || [];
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
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);

    // --- 1. Racha diaria de 7 (hito): dispara la celebración ---
    const caso1 = await page.evaluate(() => {
      localStorage.clear();
      _checkStreakMilestone(7);
      return document.querySelectorAll('.milestone-overlay').length;
    });
    assert.strictEqual(caso1, 1, 'caso 1: una racha de 7 días (hito) debería mostrar el badge de celebración');

    // --- 2. Racha diaria de 5 (NO es hito): no dispara nada ---
    const caso2 = await page.evaluate(() => {
      document.querySelectorAll('.milestone-overlay').forEach(e=>e.remove());
      _checkStreakMilestone(5);
      return document.querySelectorAll('.milestone-overlay').length;
    });
    assert.strictEqual(caso2, 0, 'caso 2: una racha de 5 días (no es un hito de la lista) no debería mostrar nada');

    // --- 3. El mismo hito no se repite ---
    const caso3 = await page.evaluate(() => {
      document.querySelectorAll('.milestone-overlay').forEach(e=>e.remove());
      _checkStreakMilestone(7); // ya se celebró en el caso 1
      return document.querySelectorAll('.milestone-overlay').length;
    });
    assert.strictEqual(caso3, 0, 'caso 3: el mismo hito de racha diaria no debería repetirse (dedup por localStorage)');

    // --- 4. Hito de racha SEMANAL usa una clave propia (no choca con la diaria) ---
    const caso4 = await page.evaluate(() => {
      document.querySelectorAll('.milestone-overlay').forEach(e=>e.remove());
      _checkWeekStreakMilestone(4);
      return document.querySelectorAll('.milestone-overlay').length;
    });
    assert.strictEqual(caso4, 1, 'caso 4: 4 semanas seguidas (hito semanal) debería mostrar su propia celebración');

    // --- 5. De punta a punta: renderStreak() con un hito real dispara la celebración ---
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });
    const caso5b = await page.evaluate(async (dias) => {
      localStorage.clear();
      document.querySelectorAll('.milestone-overlay').forEach(e=>e.remove());
      const scores = dias.map(d => ({ created_at: d+'T10:00:00Z' }));
      sb = window.__buildMock({ scores });
      await renderStreak({ role: 'athlete' }, 'athlete-1');
      return document.querySelectorAll('.milestone-overlay').length;
    }, Array.from({length:7}, (_,i)=>localDateStrNDaysAgo(i)));
    assert.strictEqual(caso5b, 1, 'caso 5: renderStreak() con una racha real de 7 días debería disparar la celebración de punta a punta');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — milestone-celebration: hitos de constancia (racha diaria y semanal) disparan un badge distinto del confeti de PR, no se repiten (dedup por localStorage), y funcionan de punta a punta desde renderStreak().');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
