'use strict';
// Test de regresión del generador automático de HYROX (nuevo enfoque,
// pedido: "generador de HYROX de cero" — 8km de carrera + las 8 postas
// oficiales, alternadas). Cubre:
//
// 1. Genera sin errores de página para 3/4/5 días/semana.
// 2. Semana de test (weeksCount>=8, igual criterio que el resto de los
//    enfoques): la simulación completa de carrera cae en el ÚLTIMO día de la
//    semana (no se repite la carrera completa varias veces en la misma
//    semana — físicamente no tiene sentido), y menciona anotar el tiempo en
//    la pestaña HYROX (conexión con el tracker que ya existe). Los días
//    anteriores de esa semana son de llegada fresca ("Pre-test"), no otra
//    simulación completa.
// 3. Variedad razonable de postas en el día "Postas — fuerza específica"
//    entre semanas (no siempre las mismas 2).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8146;

function buildSupabaseMockFn(){
  function chain(){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){ resolve({ data: [], error: null }); },
    };
    return api;
  }
  return { from: () => chain() };
}

async function setup(page){
  await page.evaluate(() => {
    sb = window.__buildMock();
    currentUser = { id: 'coach-1' };
    currentProfile = { role: 'coach', full_name: 'Luis' };
    document.getElementById('authGate').style.display = 'none';
    document.getElementById('appRoot').style.display = 'block';
    showView('prog');
  });
}

async function generar(page, { weeks, days, level='intermedio', duration='60' }){
  await page.evaluate(({ weeks, days, level, duration }) => {
    document.getElementById('genFocus').value = 'hyrox';
    document.getElementById('genWeeks').value = String(weeks);
    document.getElementById('genDays').value = String(days);
    document.getElementById('genDays').dispatchEvent(new Event('change'));
    document.getElementById('genLevel').value = level;
    document.getElementById('genDuration').value = duration;
    autoGenerateProgram();
  }, { weeks, days, level, duration });
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.addScriptTag({ content: `window.__buildMock = ${buildSupabaseMockFn.toString()};` });
    await setup(page);

    // --- 1. Genera sin errores para 3/4/5 días/semana, con y sin semana de test ---
    for(const days of [3, 4, 5]){
      await generar(page, { weeks: 4, days });
      await generar(page, { weeks: 8, days });
    }
    assert.strictEqual(pageErrors.length, 0, `Errores de página durante la generación:\n${pageErrors.join('\n')}`);
    console.log('Generación sin errores para 3/4/5 días/semana (con y sin semana de test).');

    // --- 2. Semana de test: la simulación real cae en el ÚLTIMO día, el resto es "Pre-test" ---
    for(const days of [3, 4, 5]){
      await generar(page, { weeks: 8, days });
      const dayIdxs = await page.evaluate((days) => DAY_INDEX_MAP[days], days);
      const wodTexts = await page.evaluate((dayIdxs) =>
        dayIdxs.map(idx => document.getElementById(`day_w8_d${idx}_wod`).value), dayIdxs);
      wodTexts.forEach((txt, i) => {
        const esUltimo = i === wodTexts.length - 1;
        const esSimulacionCompleta = /TEST — Simulación HYROX completa/.test(txt);
        const mencionaTracker = /pestaña HYROX/.test(txt);
        const esPreTest = /Pre-test \(llegar fresco\)/.test(txt);
        if(esUltimo){
          assert.ok(esSimulacionCompleta, `days=${days}: el último día de la semana de test debería ser la simulación completa.\n${txt}`);
          assert.ok(mencionaTracker, `days=${days}: la simulación de test debería invitar a anotar el tiempo en la pestaña HYROX.\n${txt}`);
        } else {
          assert.ok(esPreTest, `days=${days}, día ${i+1}: debería ser un día de llegada fresca ("Pre-test"), no otra simulación completa.\n${txt}`);
          assert.ok(!esSimulacionCompleta, `days=${days}, día ${i+1}: no debería repetir la simulación completa dentro de la misma semana.\n${txt}`);
        }
      });
    }
    console.log('Semana de test: la simulación real cae en el último día, el resto llega fresco (sin repetir la carrera completa).');

    // --- 3. Variedad de postas entre semanas ---
    await generar(page, { weeks: 10, days: 4 });
    const postasPorSemana = await page.evaluate(() => {
      const out = [];
      for(let w = 1; w <= 9; w++){ // semana 10 puede ser test si weeksCount>=8 — se excluye
        const txt = document.getElementById(`day_w${w}_d1_wod`).value;
        const m = txt.match(/\d+ x ([A-Za-zÁÉÍÓÚáéíóúñ ]+) \(/);
        if(m) out.push(m[1].trim());
      }
      return out;
    });
    const distintos = new Set(postasPorSemana).size;
    console.log(`Postas usadas en 9 semanas: ${JSON.stringify(postasPorSemana)} (${distintos} distintas)`);
    assert.ok(distintos >= 3, `Muy poca variedad de postas entre semanas — solo ${distintos} distinta(s) en 9 semanas.`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — hyrox-generator: genera sin errores, la semana de test tiene sentido físico, y hay variedad de postas.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
