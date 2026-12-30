'use strict';
// Test de regresión del checklist de "primeros pasos" en Home (análisis de
// activación: "el único CTA del día 1 es 1RM, no sirve a quien solo hace
// WODs/HYROX" + "sin checklist de primeros pasos"). Diseño: independiente del
// branching de renderHomeDashboard — se oculta recién cuando los 4 pasos
// (1RM, WOD, composición corporal, HYROX) están hechos, nunca antes aunque
// ya haya uno hecho. Cubre:
// 1. Sin nada registrado: los 4 pasos aparecen como botón "+".
// 2. Con algunos hechos: esos se muestran con ✓, el resto sigue con botón.
// 3. Con los 4 hechos: la card se oculta por completo.
// 4. Cada botón pendiente apunta a la vista correcta.
// 5. Fix (Luis, viendo Home junto a la Progress Hero: "¿esto no usará mucha
//    pantalla?"): con 3 de 4 pasos hechos, se compacta lo ya hecho en una
//    sola línea en vez de listar los 4 renglones completos.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8156;

function buildMockFn(state){
  function chain(table){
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
      then(resolve){
        if(table === 'scores'){
          const rows = [];
          if(state.rm) rows.push({ score_type:'load' });
          if(state.wod) rows.push({ score_type:'rounds_reps' });
          return resolve({ data: rows, error: null });
        }
        if(table === 'body_entries') return resolve({ data: state.body ? [{ id:'b1' }] : [], error: null });
        if(table === 'hyrox_results') return resolve({ data: state.hyrox ? [{ id:'h1' }] : [], error: null });
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

async function setup(page, state){
  await page.evaluate((s) => { sb = window.__buildMock(s); }, state);
  await page.evaluate(() => renderFirstStepsChecklist());
  await page.waitForTimeout(150);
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
      currentUser = { id: 'a1', email: 'daniel@test.com' };
      currentProfile = { role: 'athlete', full_name: 'Daniel' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
    });

    // --- 1. Nada registrado: los 4 pasos con botón "+" ---
    await setup(page, { rm:false, wod:false, body:false, hyrox:false });
    let visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeOnboardCard')).display !== 'none');
    assert.strictEqual(visible, true, 'Sin nada registrado, la card debería mostrarse');
    let html = await page.evaluate(() => document.getElementById('homeOnboardCard').innerHTML);
    console.log('Checklist vacío:', html);
    assert.ok(html.includes('+ Cargar tu 1RM') && html.includes('+ Registrar un WOD') && html.includes('+ Anotar tu composición corporal') && html.includes('+ Cargar una carrera de HYROX'), 'Deberían aparecer los 4 pasos como pendientes');
    assert.ok(!html.includes('✓'), 'No debería haber ningún check todavía');

    // --- 4. Botones apuntan a la vista correcta ---
    assert.ok(html.includes(`showView('rm')`));
    assert.ok(html.includes(`showView('scores')`));
    assert.ok(html.includes(`showView('body')`));
    assert.ok(html.includes(`showView('hyrox')`));

    // --- 2. Algunos hechos: esos con ✓, el resto con botón ---
    await setup(page, { rm:true, wod:false, body:true, hyrox:false });
    html = await page.evaluate(() => document.getElementById('homeOnboardCard').innerHTML);
    console.log('Checklist parcial:', html);
    assert.ok(html.includes('✓') && html.includes('Cargar tu 1RM'), 'RM debería aparecer como hecho');
    assert.ok(html.includes('Anotar tu composición corporal') && html.match(/✓[^<]*<span style="text-decoration:line-through;">Anotar tu composición corporal/), 'Composición corporal debería aparecer como hecha');
    assert.ok(html.includes('+ Registrar un WOD'), 'WOD debería seguir pendiente');
    assert.ok(html.includes('+ Cargar una carrera de HYROX'), 'HYROX debería seguir pendiente');
    visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeOnboardCard')).display !== 'none');
    assert.strictEqual(visible, true, 'Con pasos pendientes, la card debería seguir visible aunque ya haya hecho algo');

    // --- 5. Con 3 de 4 hechos: se compacta en una sola línea de resumen ---
    await setup(page, { rm:true, wod:true, body:true, hyrox:false });
    html = await page.evaluate(() => document.getElementById('homeOnboardCard').innerHTML);
    console.log('Checklist casi listo:', html);
    assert.ok(html.includes('✓ 3 de 4 listos'), `Con 3 de 4 hechos debería compactarse en un resumen, salió: ${html}`);
    assert.ok(html.includes('+ Cargar una carrera de HYROX'), 'El único paso pendiente debería seguir mostrando su botón');
    assert.ok(!html.includes('line-through'), 'Con 3 de 4 hechos no debería listar los pasos ya hechos uno por uno');
    visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeOnboardCard')).display !== 'none');
    assert.strictEqual(visible, true, 'Con 3 de 4 hechos, la card debería seguir visible (falta uno)');

    // --- 3. Los 4 hechos: la card se oculta ---
    await setup(page, { rm:true, wod:true, body:true, hyrox:true });
    visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeOnboardCard')).display !== 'none');
    assert.strictEqual(visible, false, 'Con los 4 pasos hechos, la card debería ocultarse');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — first-steps-checklist: reconoce los 4 tipos de registro, convive con progreso parcial, y desaparece recién cuando están todos hechos.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
