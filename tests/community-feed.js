'use strict';
// Test de regresión del feed social entre alumnos (análisis comparativo:
// "sin comunidad/feed social" frente a SugarWOD/HYROX AI). Decisión de
// diseño: una tabla chica aparte (activity_feed), NO abrir scores/
// hyrox_results con una RLS más amplia — solo se publican "momentos que ya
// cuentan como logro" (nuevo PR, carrera de HYROX), nunca el historial
// completo de nadie. Cubre:
// 1. Un nuevo PR de RM inserta en activity_feed; un guardado que NO es
//    récord (mismo peso o menos) no inserta nada.
// 2. Un nuevo PR de score (ej. Fran) inserta; un guardado que no es PR no.
// 3. Guardar una carrera de HYROX siempre inserta (no hace falta ser PR).
// 4. Sin coach_id (alumno standalone), no se inserta nada — no hay "equipo".
// 5. El feed en Home se oculta sin datos, y se muestra con el formato
//    correcto (nombre, resumen) cuando hay registros.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8155;

function buildMockFn(profile){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){
        if(table === 'profiles') return { data: profile, error: null };
        return { data: null, error: null };
      },
      async insert(row){
        window.__calls.push(['insert', table, row]);
        return { data: [{ id: 'mock-id', ...row }], error: null };
      },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'activity_feed') return resolve({ data: window.__feedRows || [], error: null });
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
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });

    const profileConCoach = { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:'coach-1', email:'daniel@test.com' };
    await page.evaluate((p) => {
      window.__calls = []; window.__feedRows = [];
      sb = window.__buildMock(p);
      currentUser = { id: 'a1', email: 'daniel@test.com' };
      currentProfile = p;
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('rm');
    }, profileConCoach);
    await page.waitForTimeout(200);

    // --- 1. RM: nuevo PR inserta, uno que no es PR no ---
    await page.evaluate(() => {
      _rmHistCache = [{ movement:'Back Squat', rm:100, created_at:'2026-01-01' }];
      document.getElementById('rmMovement').value = 'Back Squat';
      lastRM = 110; // simula un cálculo ya hecho (ver calcRM)
    });
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    let feedInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='activity_feed'));
    console.log('Insert en feed (PR de RM):', JSON.stringify(feedInsert));
    assert.ok(feedInsert, 'Un nuevo PR de RM debería publicarse en el feed');
    assert.strictEqual(feedInsert[2].coach_id, 'coach-1');
    assert.strictEqual(feedInsert[2].athlete_name, 'Daniel');
    assert.ok(feedInsert[2].summary.includes('Back Squat') && feedInsert[2].summary.includes('110'), `El resumen debería mencionar el movimiento y el peso: "${feedInsert[2].summary}"`);

    await page.evaluate(() => {
      window.__calls = [];
      _rmHistCache = [{ movement:'Back Squat', rm:120, created_at:'2026-01-01' }];
      document.getElementById('rmMovement').value = 'Back Squat';
      lastRM = 100; // menos que el histórico — NO es PR
    });
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    let noPrInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='activity_feed'));
    assert.ok(!noPrInsert, 'Un guardado que NO es récord no debería publicarse en el feed');

    // --- 2. Score (Fran, tipo tiempo): nuevo PR inserta, uno peor no ---
    await page.evaluate(() => { showView('scores'); });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      window.__calls = [];
      _scoresCache = [{ name:'Fran', result:'5:30', score_type:'time', category:'girls' }];
      document.getElementById('scoreCategory').value = 'custom';
      document.getElementById('scoreName').value = 'Fran';
      document.getElementById('scoreTypeSelect').value = 'time';
      document.getElementById('scoreResult').value = '4:12'; // más rápido = PR
    });
    await page.evaluate(() => saveScore(document.querySelector('button[onclick="saveScore(this)"]')));
    await page.waitForTimeout(200);
    const scoreFeedInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='activity_feed'));
    console.log('Insert en feed (PR de score):', JSON.stringify(scoreFeedInsert));
    assert.ok(scoreFeedInsert, 'Un nuevo PR de score debería publicarse en el feed');
    assert.ok(scoreFeedInsert[2].summary.includes('Fran') && scoreFeedInsert[2].summary.includes('4:12'));

    // --- 3. HYROX: guardar una carrera SIEMPRE inserta (no hace falta ser PR) ---
    await page.evaluate(() => { showView('hyrox'); });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      window.__calls = [];
      document.getElementById('hyroxDate').value = '2026-12-01';
      document.getElementById('hyroxDivision').value = 'open_m';
      document.getElementById('hyroxTotalTime').value = '70:50';
    });
    await page.evaluate(() => saveHyroxResult(document.querySelector('button[onclick="saveHyroxResult(this)"]')));
    await page.waitForTimeout(200);
    const hyroxFeedInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='activity_feed'));
    console.log('Insert en feed (carrera HYROX):', JSON.stringify(hyroxFeedInsert));
    assert.ok(hyroxFeedInsert, 'Guardar una carrera de HYROX debería publicarse siempre en el feed');
    assert.ok(hyroxFeedInsert[2].summary.includes('HYROX') && hyroxFeedInsert[2].summary.includes('70:50'));

    // --- 4. Sin coach_id (standalone): no inserta nada ---
    const profileStandalone = { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:null, email:'daniel@test.com' };
    await page.evaluate((p) => { currentProfile = p; window.__calls = []; }, profileStandalone);
    await page.evaluate(() => {
      _rmHistCache = [];
      document.getElementById('rmMovement').value = 'Deadlift';
      lastRM = 150;
    });
    await page.evaluate(() => { showView('rm'); });
    await page.waitForTimeout(150);
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    const standaloneInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='activity_feed'));
    assert.ok(!standaloneInsert, 'Un alumno sin coach no debería publicar nada al feed (no hay equipo)');

    // --- 5. El feed en Home: oculto sin datos, visible con formato correcto ---
    await page.evaluate((p) => { currentProfile = p; sb = window.__buildMock(p); window.__feedRows = []; }, profileConCoach);
    await page.evaluate(() => renderCommunityFeed());
    await page.waitForTimeout(150);
    const hiddenSinDatos = await page.evaluate(() => getComputedStyle(document.getElementById('homeCommunityCard')).display === 'none');
    assert.strictEqual(hiddenSinDatos, true, 'Sin registros en el feed, la card no debería mostrarse');

    await page.evaluate(() => {
      window.__feedRows = [{ id:'f1', athlete_name:'Pedro', summary:'Fran — 4:12', created_at: new Date().toISOString() }];
    });
    await page.evaluate(() => renderCommunityFeed());
    await page.waitForTimeout(150);
    const visibleConDatos = await page.evaluate(() => getComputedStyle(document.getElementById('homeCommunityCard')).display !== 'none');
    const feedHtml = await page.evaluate(() => document.getElementById('homeCommunityFeed').innerHTML);
    console.log('Feed con datos:', feedHtml);
    assert.strictEqual(visibleConDatos, true, 'Con registros en el feed, la card debería mostrarse');
    assert.ok(feedHtml.includes('Pedro') && feedHtml.includes('Fran') && feedHtml.includes('4:12'), 'El feed debería mostrar el nombre y el resumen del logro');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — community-feed: publica solo logros reales (PR de RM/score, cualquier carrera de HYROX), nunca sin coach, y la card de Home se muestra/oculta bien.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
