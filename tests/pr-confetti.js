'use strict';
// Tercera y última de la segunda tanda del research (pedido de Luis:
// "visual, eficiente y práctica"). SugarWOD/BTWB destacan una celebración
// de PR más vistosa que un simple toast — CSL-Fit ya tenía toast +
// tarjeta para compartir (ver pr-share-card.js) + post al feed de
// comunidad, así que acá solo se agrega un efecto visual extra
// (celebratePR(): confeti CSS liviano, sin librería externa) en el mismo
// punto donde ya se dispara el toast de "Nuevo récord personal" — no se
// toca la lógica de detección de PR (_esNuevoPR) ni la tarjeta. Cubre:
//
// 1. Un nuevo PR de RM dispara celebratePR() y agrega piezas de confeti
//    al DOM.
// 2. Un guardado que NO es récord no dispara celebratePR().
// 3. Un nuevo PR de Score también dispara celebratePR().
// 4. Las piezas de confeti se limpian solas del DOM (no quedan pegadas
//    para siempre).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8204;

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
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){ resolve({ data: [], error: null }); },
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

    const profile = { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:'coach-1', email:'daniel@test.com' };
    await page.evaluate((p) => {
      sb = window.__buildMock(p);
      currentUser = { id: 'a1', email: 'daniel@test.com' };
      currentProfile = p;
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      window.__celebrateCalls = 0;
      const _orig = window.celebratePR;
      window.celebratePR = function(){ window.__celebrateCalls++; return _orig(); };
    }, profile);

    // --- 1. Nuevo PR de RM: dispara celebratePR() y agrega confeti al DOM ---
    await page.evaluate(() => { showView('rm'); });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      _rmHistCache = [{ movement:'Back Squat', rm:100, created_at:'2026-01-01' }];
      document.getElementById('rmMovement').value = 'Back Squat';
      currentWeightUnit = 'kg';
      lastRM = 110; // nuevo PR
    });
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    const caso1 = await page.evaluate(() => ({
      calls: window.__celebrateCalls,
      pieces: document.querySelectorAll('.confetti-piece').length,
    }));
    assert.strictEqual(caso1.calls, 1, 'Un nuevo PR de RM debería disparar celebratePR() una vez');
    assert.ok(caso1.pieces > 0, 'Debería haber piezas de confeti en el DOM tras un nuevo PR');

    // --- 2. Guardado que NO es récord: no dispara celebratePR() ---
    await page.evaluate(() => { window.__celebrateCalls = 0; closePrShareCard(); });
    await page.evaluate(() => {
      _rmHistCache = [{ movement:'Back Squat', rm:120, created_at:'2026-01-01' }];
      document.getElementById('rmMovement').value = 'Back Squat';
      lastRM = 100; // menos que el histórico — NO es PR
    });
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    const caso2 = await page.evaluate(() => window.__celebrateCalls);
    assert.strictEqual(caso2, 0, 'Un guardado que no es récord no debería disparar celebratePR()');

    // --- 3. Nuevo PR de Score: también dispara celebratePR() ---
    await page.evaluate(() => { showView('scores'); window.__celebrateCalls = 0; closePrShareCard(); });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      _scoresCache = [{ name:'Fran', result:'5:30', score_type:'time', category:'girls' }];
      document.getElementById('scoreCategory').value = 'custom';
      document.getElementById('scoreName').value = 'Fran';
      document.getElementById('scoreTypeSelect').value = 'time';
      document.getElementById('scoreResult').value = '4:12'; // más rápido = PR
    });
    await page.evaluate(() => saveScore(document.querySelector('button[onclick="saveScore(this)"]')));
    await page.waitForTimeout(200);
    const caso3 = await page.evaluate(() => window.__celebrateCalls);
    assert.strictEqual(caso3, 1, 'Un nuevo PR de Score debería disparar celebratePR() una vez');

    // --- 4. El confeti se limpia solo ---
    await page.waitForTimeout(1700);
    const caso4 = await page.evaluate(() => document.querySelectorAll('.confetti-piece').length);
    assert.strictEqual(caso4, 0, 'Las piezas de confeti deberían limpiarse solas del DOM');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — pr-confetti: celebratePR() agrega confeti CSS al lograr un PR (RM y Scores), no se dispara en guardados que no son récord, y se limpia solo del DOM.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
