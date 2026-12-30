'use strict';
// Test de regresión — hallazgo de la auditoría propia (fork de investigación
// pedida por Luis: "sigue buscando más cosas para mejorar"): ninguno de los
// ~15 <canvas> de la app tenía texto alternativo. Para un lector de pantalla,
// cada gráfico era simplemente invisible — ni siquiera "hay un gráfico acá",
// nada. Se agregó role="img" + aria-label (apuntando al resumen en texto o
// historial que casi todos ya tienen al lado) a cada canvas estático del
// documento, y aria-hidden="true" al overlay de Análisis de Barra (capa
// puramente visual sobre el <video>, sin significado propio sin él).
//
// Los canvases que se arman dinámicamente con contenido real adentro
// (homeHeroSpark, barVelChart, barCompareTraj/Vel, prShareCanvas,
// weekly-summary) llevan su propio aria-label con los datos reales — ver
// bar-analysis-compare.js (caso 2) para la cobertura de los de comparación.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8215;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);

    const canvases = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('canvas')).map(c => ({
        id: c.id,
        role: c.getAttribute('role'),
        ariaLabel: c.getAttribute('aria-label'),
        ariaHidden: c.getAttribute('aria-hidden'),
      }));
    });

    assert.ok(canvases.length >= 10, `Deberían existir al menos 10 canvas estáticos en el documento, salieron ${canvases.length}`);

    for(const c of canvases){
      const esDecorativo = c.ariaHidden === 'true';
      const tieneLabel = c.role === 'img' && typeof c.ariaLabel === 'string' && c.ariaLabel.trim().length > 0;
      assert.ok(esDecorativo || tieneLabel, `#${c.id} debería tener role="img"+aria-label o aria-hidden="true", salió: ${JSON.stringify(c)}`);
    }

    // barCanvas es el overlay visual sobre el video de Análisis de Barra — se
    // marca decorativo a propósito (no tiene significado propio sin el video).
    const barCanvas = canvases.find(c => c.id === 'barCanvas');
    assert.ok(barCanvas && barCanvas.ariaHidden === 'true', 'barCanvas debería estar marcado aria-hidden');

    // El resto deberían llevar su propio texto descriptivo real, no genérico.
    const rmChart = canvases.find(c => c.id === 'rmChart');
    assert.ok(rmChart.ariaLabel.toLowerCase().includes('1rm') || rmChart.ariaLabel.toLowerCase().includes('progreso'), 'rmChart debería describir qué muestra');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — canvas-accessibility: todos los canvas del documento tienen texto alternativo (role=img+aria-label) o están marcados decorativos (aria-hidden), para que un lector de pantalla no se quede sin nada.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
