'use strict';
// Quinta de la tercera tanda (segunda ronda de research). Fitbod/Freeletics
// destacan ajustar la carga sugerida según cómo le fue al atleta la vez
// anterior (RIR/RPE simplificado) — complementa el autocompletar de último
// valor ya existente (Strong/Hevy), sin reemplazarlo: el peso prefilled
// sigue siendo EXACTAMENTE el último valor real, solo se agrega un mensaje
// cualitativo ("probá con un poco más/menos de peso"), nunca un número
// inventado. Se guarda en scores.effort (columna nueva, pendiente de que
// Luis la agregue) — la consulta de effort es SEPARADA de la de peso para
// que, si la columna no existe, la caché de peso que ya funciona no se vea
// afectada. Cubre:
//
// 1. Al guardar un RM, aparece la tarjeta "¿Cómo se sintió este peso?".
// 2. Elegir "Me sobraron reps" guarda effort='facil' vía update() con el
//    id correcto, y oculta la tarjeta.
// 3. La próxima vez que se escribe ese movimiento, el hint muestra la
//    sugerencia de subir peso — pero el valor prefilled sigue siendo el
//    último valor real, sin alterar.
// 4. Un resultado con effort='duro' sugiere bajar peso; 'justo' no agrega
//    ninguna sugerencia.
// 5. Para Scores: la tarjeta de esfuerzo solo aparece en un score tipo
//    carga, no en uno de tiempo/rondas (mismo criterio que el rest timer).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8209;

function buildMockFn(){
  const updates = [];
  window.__updates = updates;
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock', ...row }], error: null }; },
      update(row){
        const chainObj = {
          eq(field, val){
            updates.push({ table, row, field, val });
            return { then(resolve){ resolve({ data: null, error: null }); } };
          },
        };
        return chainObj;
      },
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

    await page.evaluate(() => {
      sb = window.__buildMock();
      currentUser = { id: 'a1', email: 'a1@test.com' };
      currentProfile = { role: 'athlete', full_name: 'Daniel', coach_id: null };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('rm');
    });
    await page.waitForTimeout(150);

    // --- 1. Guardar un RM muestra la tarjeta de esfuerzo ---
    await page.evaluate(() => {
      _rmHistCache = [];
      document.getElementById('rmMovement').value = 'Back Squat';
      currentWeightUnit = 'kg';
      lastRM = 100;
    });
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    const caso1 = await page.evaluate(() => getComputedStyle(document.getElementById('rmEffortCard')).display);
    assert.notStrictEqual(caso1, 'none', 'caso 1: al guardar un RM debería aparecer la tarjeta de esfuerzo');

    // --- 2. Elegir "Me sobraron reps" guarda effort='facil' y oculta la tarjeta ---
    await page.evaluate(() => setRmEffort('facil'));
    await page.waitForTimeout(100);
    const caso2 = await page.evaluate(() => ({
      display: getComputedStyle(document.getElementById('rmEffortCard')).display,
      updates: window.__updates,
    }));
    assert.strictEqual(caso2.display, 'none', 'caso 2: la tarjeta debería ocultarse tras elegir una opción');
    assert.strictEqual(caso2.updates.length, 1, 'caso 2: debería haber hecho 1 update()');
    assert.strictEqual(caso2.updates[0].table, 'scores');
    assert.strictEqual(caso2.updates[0].row.effort, 'facil');
    assert.strictEqual(caso2.updates[0].field, 'id');

    // --- 3. La sugerencia aparece en el hint sin alterar el valor prefilled ---
    const caso3 = await page.evaluate(() => {
      document.getElementById('rmWeight').value = ''; // limpio para que SÍ se prefill
      _rmByMovementCache = { 'back squat': 100 };
      _rmEffortByMovementCache = { 'back squat': 'facil' };
      document.getElementById('rmMovement').value = 'Back Squat';
      onRmMovementInput();
      return {
        hint: document.getElementById('rmMovementHint').textContent,
        weight: document.getElementById('rmWeight').value,
      };
    });
    assert.ok(caso3.hint.includes('más de peso'), `caso 3: el hint debería sugerir subir peso, salió: "${caso3.hint}"`);
    assert.strictEqual(caso3.weight, '100', `caso 3: el valor prefilled debería seguir siendo el último real (100), salió: "${caso3.weight}"`);

    // --- 4. 'duro' sugiere bajar, 'justo' no agrega nada ---
    const caso4 = await page.evaluate(() => {
      _rmEffortByMovementCache = { 'back squat': 'duro' };
      onRmMovementInput();
      const duro = document.getElementById('rmMovementHint').textContent;
      _rmEffortByMovementCache = { 'back squat': 'justo' };
      onRmMovementInput();
      const justo = document.getElementById('rmMovementHint').textContent;
      return { duro, justo };
    });
    assert.ok(caso4.duro.includes('menos de peso'), `caso 4: 'duro' debería sugerir bajar peso, salió: "${caso4.duro}"`);
    assert.ok(!caso4.justo.includes('peso') || caso4.justo === 'Último registro: 100 kg', `caso 4: 'justo' no debería agregar ninguna sugerencia, salió: "${caso4.justo}"`);

    // --- 5. En Scores: la tarjeta de esfuerzo solo aparece para carga, no para tiempo ---
    await page.evaluate(() => { showView('scores'); window.__updates.length = 0; });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      _scoresCache = [];
      document.getElementById('scoreCategory').value = 'custom';
      document.getElementById('scoreName').value = 'Deadlift';
      document.getElementById('scoreTypeSelect').value = 'load';
      document.getElementById('scoreResult').value = '150';
    });
    await page.evaluate(() => saveScore(document.querySelector('button[onclick="saveScore(this)"]')));
    await page.waitForTimeout(200);
    const caso5load = await page.evaluate(() => getComputedStyle(document.getElementById('scoreEffortCard')).display);
    assert.notStrictEqual(caso5load, 'none', 'caso 5: un score tipo carga debería mostrar la tarjeta de esfuerzo');

    await page.evaluate(() => { closePrShareCard(); document.getElementById('scoreEffortCard').style.display='none'; });
    await page.evaluate(() => {
      _scoresCache = [];
      document.getElementById('scoreCategory').value = 'custom';
      document.getElementById('scoreName').value = 'Fran';
      document.getElementById('scoreTypeSelect').value = 'time';
      document.getElementById('scoreResult').value = '4:30';
    });
    await page.evaluate(() => saveScore(document.querySelector('button[onclick="saveScore(this)"]')));
    await page.waitForTimeout(200);
    const caso5time = await page.evaluate(() => getComputedStyle(document.getElementById('scoreEffortCard')).display);
    assert.strictEqual(caso5time, 'none', 'caso 5: un score tipo tiempo NO debería mostrar la tarjeta de esfuerzo');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — effort-suggestion: la tarjeta de esfuerzo aparece al guardar una carga (RM o Scores), guarda effort correctamente, y la sugerencia futura es cualitativa sin alterar el valor prefilled real.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
