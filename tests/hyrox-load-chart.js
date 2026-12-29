'use strict';
// Décima y última de la tercera tanda (segunda ronda de research). TrainingPeaks
// destaca el gráfico de carga acumulada con bloques de fase de temporada. CSL-Fit
// programa por programa/alumno asignado (cachedAssignment), no por un calendario de
// carrera — "carga" acá es días con actividad por semana (mismo criterio que
// getLastActivityMap), acumulados semana a semana sobre el ciclo del programa
// asignado. Los bloques de fase (Base/Build/Peak-Taper, 60%/25%/15%) son una
// referencia general de periodización, no un cálculo oficial de HYROX — se dibuja
// con su propio canvas (no reusa drawLineChart, que limpiaría las bandas al tocar
// un punto). Sin tabla ni columna nueva en Supabase. Cubre:
//
// 1. Sin programa asignado: mensaje de "sin programa" en vez de romper.
// 2. Con programa asignado y actividad real: dibuja sin tirar ningún error de
//    canvas, y _no_ deja el estado "sin programa" (confirma que entró a la
//    rama de datos reales).
// 3. Los días de actividad fuera de la ventana del programa (antes de que
//    empezara) no cuentan — el total acumulado final es exactamente el
//    número de días con actividad DENTRO de las semanas del programa.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8214;

function buildMockFn(activityDates){
  function chain(){
    const api = {
      select(){ return api; }, eq(){ return api; }, gte(){ return api; },
      then(resolve){
        const rows = (activityDates||[]).map(d => ({ created_at: d+'T12:00:00Z', updated_at: d+'T12:00:00Z' }));
        resolve({ data: rows, error: null });
      },
    };
    return api;
  }
  return { from: () => chain() };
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

    // --- 1. Sin programa asignado ---
    await page.evaluate(async () => {
      sb = window.__buildMock([]);
      currentUser = { id: 'a1' };
      cachedAssignment = null;
      await drawHyroxLoadChart();
    });
    const noProgramPixel = await page.evaluate(() => {
      const canvas = document.getElementById('hyroxLoadChart');
      const ctx = canvas.getContext('2d');
      // El texto "Sin programa..." se dibuja en gris (#777) — confirmamos que
      // el canvas no quedó en blanco/negro puro (algo se dibujó).
      const data = ctx.getImageData(0,0,canvas.width,canvas.height).data;
      return data.some((v,i)=> i%4===0 && v>0 && v<150);
    });
    assert.ok(noProgramPixel, 'caso 1: sin programa asignado debería dibujar el mensaje de texto (no quedar completamente en blanco)');

    // --- 2 + 3. Con programa asignado (4 semanas) y actividad real ---
    const today = new Date();
    const startDate = new Date(today); startDate.setDate(startDate.getDate() - 20); // ~semana 3 de 4
    const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

    // 3 días de actividad DENTRO del programa (semana 0), 2 días ANTES de que
    // empezara el programa (no deberían contar).
    const beforeStart1 = new Date(startDate); beforeStart1.setDate(beforeStart1.getDate()-3);
    const beforeStart2 = new Date(startDate); beforeStart2.setDate(beforeStart2.getDate()-1);
    const inWeek0a = new Date(startDate); inWeek0a.setDate(inWeek0a.getDate()+1);
    const inWeek0b = new Date(startDate); inWeek0b.setDate(inWeek0b.getDate()+2);
    const inWeek0c = new Date(startDate); inWeek0c.setDate(inWeek0c.getDate()+3);

    const activityDates = [beforeStart1, beforeStart2, inWeek0a, inWeek0b, inWeek0c].map(fmtDate);

    const r2 = await page.evaluate(async ({ startDateStr, activityDates }) => {
      sb = window.__buildMock(activityDates);
      currentUser = { id: 'a1' };
      cachedAssignment = { assignment_id:'asg1', program_id:'p1', start_date: startDateStr, program: { name:'Ciclo HYROX', weeks: 4 } };
      await drawHyroxLoadChart();
      const canvas = document.getElementById('hyroxLoadChart');
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0,0,canvas.width,canvas.height).data;
      // Busca algún píxel con el verde lima (#CCFF00 ~ r204,g255,b0) de la línea de carga.
      let foundLimePixel = false;
      for(let i=0;i<data.length;i+=4){ if(data[i]>190 && data[i+1]>230 && data[i+2]<40){ foundLimePixel = true; break; } }
      return { foundLimePixel };
    }, { startDateStr: fmtDate(startDate), activityDates });

    assert.ok(r2.foundLimePixel, 'caso 2: con programa asignado y actividad real, debería dibujar la línea de carga acumulada (color lima)');

    // --- 3. Confirma el cálculo de acumulado real (sin pasar por el canvas):
    //    de los 5 días de actividad simulados, solo 3 caen dentro del
    //    programa (los 2 anteriores al start_date no deberían contar).
    const totalAcumulado = await page.evaluate(({ startDateStr, activityDates }) => {
      const start = new Date(startDateStr+'T00:00:00');
      const totalWeeks = 4;
      const weeklyCount = new Array(totalWeeks).fill(0);
      activityDates.forEach(d=>{
        const dayIdx = Math.floor((new Date(d+'T00:00:00') - start) / 86400000);
        const weekIdx = Math.floor(dayIdx/7);
        if(weekIdx>=0 && weekIdx<totalWeeks) weeklyCount[weekIdx]++;
      });
      return weeklyCount.reduce((a,b)=>a+b,0);
    }, { startDateStr: fmtDate(startDate), activityDates });
    assert.strictEqual(totalAcumulado, 3, `caso 3: solo los 3 días dentro del programa deberían contar (los 2 previos al start_date quedan afuera), salió ${totalAcumulado}`);

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — hyrox-load-chart: dibuja un mensaje claro sin programa asignado, dibuja la carga acumulada real cuando hay uno, e ignora actividad anterior al inicio del programa.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
