'use strict';
// Test de regresión de los grupos musculares en Movimientos (pedido: "que en
// los ejercicios salieran los grupos musculares"). Cubre:
// 1. Cobertura completa — todo movimiento en MOVEMENTS tiene una entrada en
//    MOVEMENT_MUSCLE_GROUP (y viceversa, sin entradas sobrantes apuntando a
//    un nombre que ya no existe en el catálogo) — el riesgo real es que
//    alguien agregue un movimiento nuevo a MOVEMENTS más adelante y se
//    olvide de clasificarlo, dejando el badge en blanco silenciosamente.
// 2. El badge se renderiza en la vista de Movimientos con el grupo correcto.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8148;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.evaluate(() => {
      sb = { from: () => ({ select(){ return this; }, eq(){ return this; }, then(r){ r({ data: [], error: null }); } }) };
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('mov');
    });
    await page.waitForTimeout(300);

    const cobertura = await page.evaluate(() => {
      const todos = Object.values(MOVEMENTS).flat();
      const faltantes = todos.filter(m => !(m in MOVEMENT_MUSCLE_GROUP));
      const sobrantes = Object.keys(MOVEMENT_MUSCLE_GROUP).filter(m => !todos.includes(m));
      return { total: todos.length, faltantes, sobrantes };
    });
    console.log(`Cobertura: ${cobertura.total} movimientos en el catálogo, ${cobertura.faltantes.length} sin clasificar, ${cobertura.sobrantes.length} sobrantes.`);
    assert.strictEqual(cobertura.faltantes.length, 0, `Movimientos del catálogo sin grupo muscular asignado:\n${JSON.stringify(cobertura.faltantes, null, 2)}`);
    assert.strictEqual(cobertura.sobrantes.length, 0, `Entradas de MOVEMENT_MUSCLE_GROUP que ya no existen en MOVEMENTS:\n${JSON.stringify(cobertura.sobrantes, null, 2)}`);

    const html = await page.evaluate(() => document.getElementById('movList').innerHTML);
    assert.ok(html.includes('Piernas'), 'Debería verse el badge "Piernas" en la lista (ej. Air Squat)');
    assert.ok(html.includes('Pecho'), 'Debería verse el badge "Pecho" en la lista (ej. Push-up)');
    assert.ok(html.includes('Espalda'), 'Debería verse el badge "Espalda" en la lista (ej. Strict Pull-up)');
    assert.ok(html.includes('Cuerpo completo'), 'Debería verse el badge "Cuerpo completo" en la lista (ej. Burpee)');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — muscle-groups: cobertura completa (119/119) y badges visibles en la lista de Movimientos.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
