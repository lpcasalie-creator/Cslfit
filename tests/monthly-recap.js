'use strict';
// Test de regresión del "Resumen del mes" en Home — feature nueva (pedido:
// "cómo vendérsela a alumnos para que lleven sus registros mensuales"). El
// análisis identificó que la app ya tenía los datos (peso, PRs, check-ins)
// pero nunca los juntaba en un momento mensual concreto — esta tarjeta es
// ese momento, y es justamente lo que se mostraría como gancho de venta, así
// que vale la pena protegerla de regresiones igual que cualquier otro fix
// real de esta sesión.
//
// Cubre:
// 1. Delta de peso/grasa: último valor del mes vs. último valor ANTES de
//    empezar el mes (no el primero del mes).
// 2. PRs del mes calendario (no rolling 30 días, a propósito — ver
//    _renderMonthlyRecap), deduplicados por nombre de movimiento.
// 3. Conteo de días activos (check-ins) del mes.
// 4. Estado vacío: alumno sin ningún dato — debe mostrar CTAs, no quedar en blanco.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8143;

function buildMockFn(rows){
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
      then(resolve){ resolve({ data: (rows && rows[table]) || [], error: null }); },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

async function renderHomeWith(page, rows){
  await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });
  await page.evaluate((rows) => {
    sb = window.__buildMock(rows);
    currentUser = { id: 'ath-1' };
    currentProfile = { role: 'athlete', plan: 'tracking' };
    document.getElementById('authGate').style.display = 'none';
    document.getElementById('appRoot').style.display = 'block';
    showView('home');
  }, rows);
  await page.waitForTimeout(250);
  return page.evaluate(() => ({
    title: document.getElementById('homeMonthlyRecapTitle').textContent,
    html: document.getElementById('homeMonthlyRecapBody').innerHTML,
  }));
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);

    const hoy = new Date();
    const y = hoy.getFullYear(), m = String(hoy.getMonth() + 1).padStart(2, '0');
    const inicioMes = `${y}-${m}`;
    const mesAnterior = hoy.getMonth() === 0 ? `${y - 1}-12-15` : `${y}-${String(hoy.getMonth()).padStart(2, '0')}-15`;

    // Caso 1: con datos — delta de peso, 1 PR deduplicado, 2 check-ins.
    const r1 = await renderHomeWith(page, {
      body_entries: [
        { entry_date: mesAnterior, weight: 80.0, pgc: 20.0 },
        { entry_date: `${inicioMes}-05`, weight: 78.5, pgc: 18.5 },
      ],
      scores: [
        { name: 'Back Squat', result: '100', score_type: 'load', created_at: `${mesAnterior}T12:00:00.000Z` },
        { name: 'Back Squat', result: '110', score_type: 'load', created_at: `${inicioMes}-03T12:00:00.000Z` },
        { name: 'Back Squat', result: '115', score_type: 'load', created_at: `${inicioMes}-20T12:00:00.000Z` },
        { name: 'Fran', result: '5:30', score_type: 'time', created_at: `${mesAnterior}T12:00:00.000Z` },
      ],
      checkins: [
        { checkin_date: `${inicioMes}-01` },
        { checkin_date: `${inicioMes}-02` },
        { checkin_date: mesAnterior },
      ],
    });
    console.log(`Caso 1 (con datos): ${r1.title}`);
    console.log(r1.html);
    assert.ok(/78\.5 kg \(-1\.5 kg este mes\)/.test(r1.html), 'Delta de peso incorrecto o ausente');
    assert.ok(/18\.5% grasa \(-1\.5% grasa este mes\)/.test(r1.html), 'Delta de % grasa incorrecto o ausente');
    assert.ok(/1 — Back Squat/.test(r1.html), 'PR del mes no deduplicado correctamente (Back Squat mejoró 2 veces este mes, debe contar como 1 movimiento)');
    assert.ok(!/Fran/.test(r1.html), 'El PR del mes anterior (Fran) no debería aparecer en el resumen de este mes');
    assert.ok(/<b>2<\/b>/.test(r1.html), 'Conteo de días activos del mes incorrecto (esperado 2, el check-in del mes anterior no cuenta)');

    // Caso 2: sin ningún dato — debe mostrar CTAs, no quedar en blanco.
    const r2 = await renderHomeWith(page, {});
    console.log(`Caso 2 (sin datos): ${r2.title}`);
    console.log(r2.html);
    assert.ok(r2.html.trim().length > 0, 'El resumen del mes quedó vacío en vez de mostrar un CTA');
    assert.ok(/Cargar/.test(r2.html) && /Registrar/.test(r2.html), 'Faltan los CTAs de "Cargar"/"Registrar" en el estado vacío');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — monthly-recap: delta de peso, PRs deduplicados por mes calendario, conteo de check-ins y estado vacío, todo correcto.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
