'use strict';
// Tercera tanda del pulido visual pedido por Luis — esta vez los gráficos
// en sí ("¿Y los gráficos... por ejemplo?" → confirmó: progreso de RM/
// Scores/peso, y distribución muscular/carga HYROX). Dos cambios:
//
// 1. _renderLineChart (compartido por RM/Scores/Body/HYROX postas/PFT) y
//    drawHyroxLoadChart ahora dibujan un relleno con degradé lima bajo la
//    curva (look "glossy", mismo tono que la línea) — puramente decorativo,
//    se dibuja ANTES de la línea/puntos/tooltip, no toca ninguna
//    coordenada ni la lógica de tap-to-inspect.
// 2. renderMuscleDistribution ahora dibuja, además de la leyenda de
//    siempre (que muscle-distribution.js ya cubre), un donut de canvas con
//    la misma proporción — mismos colores de MUSCLE_GROUP_COLORS.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8217;

function hexToRgb(hex){
  const h = hex.replace('#','');
  return [0,2,4].map(i => parseInt(h.slice(i,i+2), 16));
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);

    // --- 1. _renderLineChart dibuja el relleno con degradé esperado ---
    const lineChartGrad = await page.evaluate(() => {
      const orig = CanvasRenderingContext2D.prototype.createLinearGradient;
      const calls = [];
      CanvasRenderingContext2D.prototype.createLinearGradient = function(...args){
        const grad = orig.apply(this, args);
        const stops = [];
        const origAdd = grad.addColorStop.bind(grad);
        grad.addColorStop = (offset, color) => { stops.push({ offset, color }); return origAdd(offset, color); };
        calls.push(stops);
        return grad;
      };
      drawLineChart('rmChart', [{ label:'a', value:10 }, { label:'b', value:20 }, { label:'c', value:15 }], {});
      CanvasRenderingContext2D.prototype.createLinearGradient = orig;
      return calls;
    });
    assert.ok(lineChartGrad.length >= 1, 'caso 1: _renderLineChart debería crear un gradiente para el relleno bajo la curva');
    const lcStops = lineChartGrad[0];
    assert.ok(lcStops.some(s => s.offset === 0 && /rgba\(204,\s*255,\s*0,\s*0\.22\)/.test(s.color)), `caso 1: el gradiente debería empezar en rgba(204,255,0,0.22), salió: ${JSON.stringify(lcStops)}`);
    assert.ok(lcStops.some(s => s.offset === 1 && /rgba\(204,\s*255,\s*0,\s*0\)/.test(s.color)), `caso 1: el gradiente debería terminar transparente, salió: ${JSON.stringify(lcStops)}`);

    // --- 2. drawHyroxLoadChart dibuja el mismo relleno, encima de las
    //    bandas de fase (sin reusar _renderLineChart, ver su propio comentario) ---
    const hyroxGrad = await page.evaluate(async () => {
      const orig = CanvasRenderingContext2D.prototype.createLinearGradient;
      const calls = [];
      CanvasRenderingContext2D.prototype.createLinearGradient = function(...args){
        const grad = orig.apply(this, args);
        const stops = [];
        const origAdd = grad.addColorStop.bind(grad);
        grad.addColorStop = (offset, color) => { stops.push({ offset, color }); return origAdd(offset, color); };
        calls.push(stops);
        return grad;
      };
      currentUser = { id: 'me' };
      cachedAssignment = { program: { weeks: 8 }, start_date: '2026-11-01' };
      window.getRecentActivityDates = async () => ['2026-11-02','2026-11-03'];
      await drawHyroxLoadChart();
      CanvasRenderingContext2D.prototype.createLinearGradient = orig;
      return calls;
    });
    assert.ok(hyroxGrad.length >= 1, 'caso 2: drawHyroxLoadChart debería crear un gradiente para el relleno bajo la curva de carga acumulada');
    assert.ok(hyroxGrad[0].some(s => s.offset === 0 && /rgba\(204,\s*255,\s*0,\s*0\.22\)/.test(s.color)), 'caso 2: mismo degradé lima que el resto de los gráficos');

    // --- 3. renderMuscleDistribution dibuja un donut con los colores
    //    reales de MUSCLE_GROUP_COLORS, con un agujero en el centro ---
    const donutResult = await page.evaluate(async () => {
      sb = { from: () => ({
        select(){ return this; }, eq(){ return this; }, gte(){ return this; },
        then(resolve){ resolve({ data: [
          { name: 'Back Squat', created_at: new Date().toISOString() },
          { name: 'Front Squat', created_at: new Date().toISOString() },
        ], error: null }); },
      }) };
      await renderMuscleDistribution({ role: 'athlete' }, 'athlete-1');
      const canvas = document.getElementById('homeMuscleDistDonut');
      const ctx = canvas.getContext('2d');
      const topPixel = ctx.getImageData(canvas.width/2, canvas.height/2 - 40, 1, 1).data;
      const centerPixel = ctx.getImageData(canvas.width/2, canvas.height/2, 1, 1).data;
      return { top: [topPixel[0], topPixel[1], topPixel[2]], center: [centerPixel[0], centerPixel[1], centerPixel[2]] };
    });
    const piernasRgb = hexToRgb('#8fd694'); // Back Squat / Front Squat -> Piernas, único grupo -> círculo completo de ese color
    assert.deepStrictEqual(donutResult.top, piernasRgb, `caso 3: el donut debería pintarse con el color de Piernas (${piernasRgb}), salió: ${donutResult.top}`);
    assert.deepStrictEqual(donutResult.center, [26,26,26], `caso 3: el centro del donut debería quedar como agujero (fondo de card, #1a1a1a), salió: ${donutResult.center}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — chart-visual-polish: los gráficos de progreso (RM/Scores/Body/HYROX) tienen el relleno con degradé, y la distribución muscular ahora tiene un donut además de la leyenda.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
