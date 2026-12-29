'use strict';
// Segunda de la tercera tanda (segunda ronda de research: Whoop/Oura,
// TrainingPeaks/Final Surge, Wodify, Fitbod/Freeletics, gamificación tipo
// Duolingo). Duolingo destaca el "freeze" de racha: 1 día protegido sin
// perder la racha (viaje, lesión leve), limitado a 1 por mes para que no
// se use trivialmente. Diseño: un freeze se guarda en streak_freezes
// (tabla nueva, pendiente de que Luis la cree en Supabase — SQL en el
// comentario de renderStreak() en index.html) y se SUMA al set de fechas
// con actividad ANTES de llamar a _computeStreakDays — esa función no se
// toca para nada (su test existente, training-streak.js, sigue pasando
// sin cambios). Cubre:
//
// 1. Un día congelado dentro de un hueco mantiene la racha viva (cuenta
//    como si hubiera actividad real ese día).
// 2. El botón de freeze se oculta si ya se usó uno este mes.
// 3. El botón de freeze se oculta si hoy ya hay actividad real (no hace
//    falta congelar un día que ya se entrenó).
// 4. useStreakFreeze() inserta el freeze de hoy y vuelve a renderizar,
//    extendiendo la racha visible.
// 5. El botón se muestra cuando corresponde: racha activa, sin actividad
//    hoy, sin freeze usado este mes.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8206;

function localDateStrNDaysAgo(n){
  const d = new Date(); d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function buildMockFn(activityByTable, freezeDates){
  const freezes = (freezeDates||[]).map(d => ({ freeze_date: d }));
  function chain(table){
    if(table === 'streak_freezes'){
      const api = {
        select(){ return api; }, eq(){ return api; },
        gte(){ return api; },
        then(resolve){ resolve({ data: freezes.slice(), error: null }); },
        async insert(row){ freezes.push({ freeze_date: row.freeze_date }); return { data: [row], error: null }; },
      };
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
    await page.addInitScript(buildMockFn.toString() + '\nwindow.__buildMock = buildMockFn;');
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    // --- 1. Un hueco de 1 día, pero congelado: la racha sigue viva ---
    // Actividad real: hoy, ayer, hace 3 días (falta hace 2 días) — sin
    // freeze, training-streak.js ya prueba que esto corta en 2. Acá el
    // día -2 está congelado, así que debería seguir contando hasta el -3.
    const caso1 = await page.evaluate(async (d) => {
      sb = window.__buildMock(
        { scores: [{ created_at: d[0]+'T10:00:00Z' }, { created_at: d[1]+'T10:00:00Z' }, { created_at: d[3]+'T10:00:00Z' }] },
        [d[2]]
      );
      currentUser = { id: 'athlete-1' };
      currentProfile = { role: 'athlete' };
      await renderStreak({ role: 'athlete' }, 'athlete-1');
      return document.getElementById('homeStreak').textContent;
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1), localDateStrNDaysAgo(2), localDateStrNDaysAgo(3)]);
    assert.ok(caso1.includes('4'), `caso 1: con el día -2 congelado, la racha debería seguir hasta 4, salió: "${caso1}"`);

    // --- 2. Botón oculto si ya se usó un freeze este mes ---
    const hoyStr = localDateStrNDaysAgo(0);
    const thisMonthKey = `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}`;
    const caso2 = await page.evaluate(async (d) => {
      sb = window.__buildMock(
        { scores: [{ created_at: d[1]+'T10:00:00Z' }, { created_at: d[2]+'T10:00:00Z' }] }, // sin actividad hoy
        [d.freezeThisMonth]
      );
      await renderStreak({ role: 'athlete' }, 'athlete-1');
      return getComputedStyle(document.getElementById('homeStreakFreezeBtn')).display;
    }, { 1: localDateStrNDaysAgo(1), 2: localDateStrNDaysAgo(2), freezeThisMonth: `${thisMonthKey}-01` });
    assert.strictEqual(caso2, 'none', 'caso 2: el botón de freeze debería ocultarse si ya se usó uno este mes');

    // --- 3. Botón oculto si hoy ya hay actividad real ---
    const caso3 = await page.evaluate(async (d) => {
      sb = window.__buildMock(
        { scores: [{ created_at: d[0]+'T10:00:00Z' }, { created_at: d[1]+'T10:00:00Z' }] }, // hoy ya entrenó
        []
      );
      await renderStreak({ role: 'athlete' }, 'athlete-1');
      return getComputedStyle(document.getElementById('homeStreakFreezeBtn')).display;
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1)]);
    assert.strictEqual(caso3, 'none', 'caso 3: el botón de freeze debería ocultarse si hoy ya hay actividad real');

    // --- 4 + 5. Botón visible cuando corresponde, y usarlo extiende la racha ---
    const caso45 = await page.evaluate(async (d) => {
      sb = window.__buildMock(
        { scores: [{ created_at: d[1]+'T10:00:00Z' }, { created_at: d[2]+'T10:00:00Z' }] }, // sin actividad hoy, racha de 2 (ayer+anteayer)
        []
      );
      await renderStreak({ role: 'athlete' }, 'athlete-1');
      const visibleBefore = getComputedStyle(document.getElementById('homeStreakFreezeBtn')).display;
      const textoBefore = document.getElementById('homeStreak').textContent;
      await useStreakFreeze('athlete-1');
      const textoAfter = document.getElementById('homeStreak').textContent;
      return { visibleBefore, textoBefore, textoAfter };
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1), localDateStrNDaysAgo(2)]);
    assert.notStrictEqual(caso45.visibleBefore, 'none', 'caso 5: el botón de freeze debería estar visible con racha activa, sin actividad hoy, sin freeze este mes');
    assert.ok(caso45.textoBefore.includes('2'), `caso 4: antes de usar el freeze la racha debería ser 2, salió: "${caso45.textoBefore}"`);
    assert.ok(caso45.textoAfter.includes('3'), `caso 4: después de usar el freeze (cuenta hoy) la racha debería subir a 3, salió: "${caso45.textoAfter}"`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — streak-freeze: un día congelado mantiene viva la racha sin tocar _computeStreakDays, el botón respeta el límite de 1 por mes y se oculta si hoy ya hay actividad real, y useStreakFreeze() extiende la racha visible.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
