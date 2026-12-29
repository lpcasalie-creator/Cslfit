'use strict';
// Pedido de Luis ("buscar mejoras comparándonos con otras apps... visual,
// eficiente y práctica"). Research: el patrón #1 que define "se siente
// rápida" en apps de logging de fuerza como Strong/Hevy es mostrar/
// precargar automáticamente el último peso o resultado al escribir un
// movimiento ya cargado antes — hoy en CSL-Fit había que acordarse o ir a
// buscarlo al historial. Se agrega en los dos formularios de carga
// rápida (RM y Scores), reusando los caches que ya existían (sin
// consultas nuevas a la base):
//
// 1. RM: escribir un movimiento ya cargado (match case-insensitive/sin
//    acentos, mismo criterio que _normalizeMovementName) muestra el
//    último RM y precarga el campo de peso, convertido a la unidad de
//    preferencia (kg/lb) — reusa _rmByMovementCache.
// 2. RM: un movimiento nuevo (sin match) no muestra pista ni toca el
//    campo de peso.
// 3. RM: si el atleta ya escribió un peso, escribir el movimiento NO se
//    lo pisa (la sugerencia nunca gana sobre lo que el atleta ya tipeó).
// 4. Scores: mismo patrón que RM pero con el resultado como texto libre
//    (sin conversión de unidad — "result" es texto libre), usando el
//    match MÁS RECIENTE cuando hay varios registros con el mismo nombre.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8196;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    // --- Caso 1: RM con match precarga el peso convertido a la unidad de preferencia ---
    const case1 = await page.evaluate(() => {
      currentWeightUnit = 'lb'; // justo el caso donde una conversión mal hecha se nota
      _rmByMovementCache = { 'back squat': 100 }; // 100kg guardado
      document.getElementById('rmWeight').value = '';
      document.getElementById('rmMovement').value = 'Back Squat';
      onRmMovementInput();
      return {
        hint: document.getElementById('rmMovementHint').textContent,
        hintVisible: getComputedStyle(document.getElementById('rmMovementHint')).display !== 'none',
        weight: document.getElementById('rmWeight').value,
      };
    });
    assert.ok(case1.hintVisible, 'caso 1: debería mostrar la pista de último registro');
    assert.ok(case1.hint.includes('lb'), 'caso 1: la pista debería mostrar la unidad de preferencia (lb)');
    assert.ok(Number(case1.weight) > 200 && Number(case1.weight) < 230, `caso 1: debería precargar ~220lb (100kg convertidos), llegó ${case1.weight}`);

    // --- Caso 2: movimiento sin match no muestra pista ni toca el peso ---
    const case2 = await page.evaluate(() => {
      currentWeightUnit = 'kg';
      _rmByMovementCache = { 'back squat': 100 };
      document.getElementById('rmWeight').value = '';
      document.getElementById('rmMovement').value = 'Overhead Squat'; // no está en el cache
      onRmMovementInput();
      return {
        hintVisible: getComputedStyle(document.getElementById('rmMovementHint')).display !== 'none',
        weight: document.getElementById('rmWeight').value,
      };
    });
    assert.strictEqual(case2.hintVisible, false, 'caso 2: sin match no debería mostrar la pista');
    assert.strictEqual(case2.weight, '', 'caso 2: sin match no debería tocar el campo de peso');

    // --- Caso 3: un peso ya escrito por el atleta nunca se pisa ---
    const case3 = await page.evaluate(() => {
      currentWeightUnit = 'kg';
      _rmByMovementCache = { 'back squat': 100 };
      document.getElementById('rmWeight').value = '77'; // el atleta ya escribió algo
      document.getElementById('rmMovement').value = 'Back Squat';
      onRmMovementInput();
      return document.getElementById('rmWeight').value;
    });
    assert.strictEqual(case3, '77', 'caso 3: un peso ya escrito no debería pisarse con la sugerencia');

    // --- Caso 4: Scores usa el match más reciente y no convierte unidades (texto libre) ---
    const case4 = await page.evaluate(() => {
      _scoresCache = [
        { name: 'Fran', result: '4:10', created_at: '2026-02-01' }, // más reciente, primero (mismo orden que renderScores)
        { name: 'Fran', result: '4:32', created_at: '2026-01-01' },
      ];
      document.getElementById('scoreResult').value = '';
      document.getElementById('scoreName').value = 'fran'; // minúscula a propósito, para probar el match case-insensitive
      onScoreNameInput();
      return {
        hint: document.getElementById('scoreNameHint').textContent,
        result: document.getElementById('scoreResult').value,
      };
    });
    assert.ok(case4.hint.includes('4:10'), 'caso 4: la pista debería mostrar el resultado más reciente (4:10), no el más viejo');
    assert.strictEqual(case4.result, '4:10', 'caso 4: debería precargar el resultado más reciente tal cual, sin conversión');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — last-value-autofill: RM y Scores muestran/precargan el último registro al escribir un movimiento ya cargado, sin pisar lo que el atleta ya haya escrito.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
