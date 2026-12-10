'use strict';
// Test de regresión de los grupos musculares en Movimientos (pedido: "que en
// los ejercicios salieran los grupos musculares", y luego "que eso salga
// primero... al fondo se pierde" — la vista tiene ~19.000px, un badge
// enterrado en cada fila no sirve para encontrar "todo lo de piernas" sin
// scrollear todo). Cubre:
// 1. Cobertura completa — todo movimiento en MOVEMENTS tiene una entrada en
//    MOVEMENT_MUSCLE_GROUP (y viceversa, sin entradas sobrantes apuntando a
//    un nombre que ya no existe en el catálogo) — el riesgo real es que
//    alguien agregue un movimiento nuevo a MOVEMENTS más adelante y se
//    olvide de clasificarlo, dejando el badge en blanco silenciosamente.
// 2. El badge se renderiza en la vista de Movimientos con el grupo correcto.
// 3. Los chips de filtro por grupo: clickear uno filtra la lista entera a
//    solo ese grupo, y clickearlo de nuevo quita el filtro (mismo hallazgo
//    real que ya picó al implementarlo: JSON.stringify dentro de un
//    onclick="..." con comillas dobles rompía el HTML en el click).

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

    // Chips de filtro: clickear "Pecho" (vía DOM, no llamando a la función
    // directo — así se prueba también el onclick="..." generado, que es
    // justo donde picó el bug real de comillas).
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('#movMuscleFilters button')).find(b => b.textContent.trim() === 'Pecho');
      btn.click();
    });
    await page.waitForTimeout(150);
    const filtrado = await page.evaluate(() => ({
      count: document.querySelectorAll('#movList .score-item').length,
      incluyeAirSquat: document.getElementById('movList').innerHTML.includes('Air Squat'),
      incluyeBenchPress: document.getElementById('movList').innerHTML.includes('Bench Press'),
    }));
    console.log('Tras filtrar por "Pecho":', JSON.stringify(filtrado));
    assert.ok(filtrado.count > 0 && filtrado.count < 20, `El filtro "Pecho" debería dejar un puñado de resultados, no ${filtrado.count}`);
    assert.strictEqual(filtrado.incluyeAirSquat, false, '"Air Squat" (Piernas) no debería aparecer filtrando por Pecho');
    assert.ok(filtrado.incluyeBenchPress, '"Bench Press" (Pecho) debería aparecer filtrando por Pecho');

    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('#movMuscleFilters button')).find(b => b.textContent.trim() === 'Pecho');
      btn.click();
    });
    await page.waitForTimeout(150);
    const sinFiltro = await page.evaluate(() => ({
      count: document.querySelectorAll('#movList .score-item').length,
      incluyeAirSquat: document.getElementById('movList').innerHTML.includes('Air Squat'),
    }));
    console.log('Tras clickear "Pecho" de nuevo (debe quitar el filtro):', JSON.stringify(sinFiltro));
    assert.strictEqual(sinFiltro.count, 121, 'Clickear el mismo chip de nuevo debería quitar el filtro y mostrar los 121 movimientos');
    assert.ok(sinFiltro.incluyeAirSquat, '"Air Squat" debería volver a aparecer sin filtro activo');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — muscle-groups: cobertura completa (121/121), badges visibles, y los chips de filtro funcionan (filtrar y des-filtrar).');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
