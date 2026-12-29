'use strict';
// Novena de la tercera tanda (segunda ronda de research). Fitbod destaca el
// botón "hoy me duele X" con sustitución de movimiento sugerida. 100% cliente
// — reusa MOVEMENT_MUSCLE_GROUP (la misma taxonomía del gráfico de
// distribución muscular) y una lista acotada/conservadora de movimientos de
// riesgo por zona (PAIN_HIGH_RISK_MOVEMENTS) — no es diagnóstico médico, solo
// evita sugerir del mismo grupo muscular algo que también está en la lista
// de riesgo de esa zona. Sin consulta a Supabase, sin tabla nueva. Cubre:
//
// 1. Un movimiento de riesgo conocido para una zona (Overhead Squat/Hombro)
//    marca el aviso correspondiente y sugiere alternativas de Piernas que
//    NO estén en la lista de riesgo de hombro.
// 2. Un movimiento que no es de riesgo para la zona elegida muestra el
//    mensaje más suave ("no suele ser..."), con igual alternativas.
// 3. Sin movimiento elegido, pide elegir uno primero.
// 4. Las sugerencias nunca incluyen al movimiento elegido ni a ningún otro
//    de la lista de riesgo de esa zona.
// 5. Siempre incluye el descargo de que no reemplaza a un profesional de salud.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8213;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);

    await page.evaluate(() => { populatePainMovementSelect(); });

    // --- 1. Movimiento de riesgo conocido: Overhead Squat / Hombro ---
    const r1 = await page.evaluate(() => {
      document.getElementById('painArea').value = 'Hombro';
      document.getElementById('painMovement').value = 'Overhead Squat';
      renderMovementSubstitute();
      return document.getElementById('painSubstituteResult').innerHTML;
    });
    assert.ok(r1.includes('suele cargar hombro'), `caso 1: debería marcar que Overhead Squat suele cargar hombro, salió: ${r1}`);
    assert.ok(r1.includes('Piernas'), `caso 1: debería sugerir del grupo muscular Piernas, salió: ${r1}`);

    // --- 2. Movimiento que no es de riesgo para la zona: mensaje más suave ---
    const r2 = await page.evaluate(() => {
      document.getElementById('painArea').value = 'Rodilla';
      document.getElementById('painMovement').value = 'Ring Row';
      renderMovementSubstitute();
      return document.getElementById('painSubstituteResult').innerHTML;
    });
    assert.ok(r2.includes('no suele ser de los movimientos que más cargan rodilla'), `caso 2: debería usar el mensaje suave para un movimiento no flaggeado, salió: ${r2}`);
    assert.ok(r2.includes('Espalda'), `caso 2: Ring Row es de Espalda — debería sugerir alternativas de ese grupo, salió: ${r2}`);

    // --- 3. Sin movimiento elegido ---
    const r3 = await page.evaluate(() => {
      document.getElementById('painMovement').value = '';
      renderMovementSubstitute();
      return document.getElementById('painSubstituteResult').innerHTML;
    });
    assert.ok(r3.includes('Elige primero un movimiento'), `caso 3: sin movimiento elegido debería pedir elegir uno, salió: ${r3}`);

    // --- 4. Las sugerencias no repiten el movimiento elegido ni otros de riesgo de esa zona ---
    const r4 = await page.evaluate(() => {
      return _getMovementSubstitutes('Back Squat', 'Rodilla');
    });
    assert.ok(!r4.substitutes.includes('Back Squat'), 'caso 4: no debería sugerirse a sí mismo');
    const riesgoRodilla = await page.evaluate(() => PAIN_HIGH_RISK_MOVEMENTS['Rodilla']);
    r4.substitutes.forEach(m => assert.ok(!riesgoRodilla.includes(m), `caso 4: ${m} no debería estar en la lista de riesgo de Rodilla`));
    assert.strictEqual(r4.grupo, 'Piernas', 'caso 4: Back Squat debería clasificar como Piernas');

    // --- 5. Siempre incluye el descargo ---
    assert.ok(r1.includes('no reemplaza la evaluación de un profesional de salud'), 'caso 5: debería incluir siempre el descargo de salud');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — pain-substitute: "hoy me duele X" sugiere alternativas del mismo grupo muscular evitando la lista de riesgo de esa zona, con el descargo de salud siempre presente.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
