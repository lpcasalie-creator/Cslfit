'use strict';
// Test de regresión del resumen de facturación mensual (análisis de
// experiencia del coach: "ya registras cada pago, pero no hay un 'cuánto
// cobré este mes' agregado"). Diseño: suma solo los pagos CON monto, pero el
// conteo incluye también los marcados sin detalle (para no parecer que
// faltan pagos que sí quedaron registrados). Cubre:
// 1. Sin ningún pago este mes: la card se oculta.
// 2. Con pagos con monto: suma correcta, formateada en pesos chilenos.
// 3. Con una mezcla de pagos con y sin monto: el conteo total incluye ambos,
//    y lo aclara explícitamente.
// 4. Pagos de OTRO mes no se cuentan (el filtro de fecha funciona).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8159;

function buildMockFn(rows){
  function chain(table){
    let gteVal = null, lteVal = null;
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; },
      gte(field, val){ gteVal = val; return api; },
      lte(field, val){ lteVal = val; return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'payment_log'){
          const filtered = rows.filter(r => (!gteVal || r.paid_on>=gteVal) && (!lteVal || r.paid_on<=lteVal));
          return resolve({ data: filtered, error: null });
        }
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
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
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
    });

    // --- 1. Sin pagos este mes: la card se oculta ---
    await page.evaluate((rows) => { sb = window.__buildMock(rows); }, []);
    await page.evaluate(() => renderRevenueSummary());
    await page.waitForTimeout(150);
    let visible = await page.evaluate(() => getComputedStyle(document.getElementById('revenueSummaryCard')).display !== 'none');
    assert.strictEqual(visible, false, 'Sin pagos este mes, la card debería ocultarse');

    // --- 2. Con pagos con monto: suma correcta ---
    const hoy = await page.evaluate(() => _todayDateStr());
    await page.evaluate((rows) => { sb = window.__buildMock(rows); }, [{amount:30000, paid_on:hoy},{amount:25000, paid_on:hoy}]);
    await page.evaluate(() => renderRevenueSummary());
    await page.waitForTimeout(150);
    visible = await page.evaluate(() => getComputedStyle(document.getElementById('revenueSummaryCard')).display !== 'none');
    assert.strictEqual(visible, true, 'Con pagos este mes, la card debería mostrarse');
    let body = await page.evaluate(() => document.getElementById('revenueSummaryBody').innerHTML);
    console.log('Resumen con 2 pagos con monto:', body);
    assert.ok(body.includes('55.000') || body.includes('55,000'), `Debería sumar 30.000+25.000=55.000, llegó: "${body}"`);
    assert.ok(body.includes('2 pagos'), 'Debería mostrar el conteo de pagos');

    // --- 3. Mezcla con y sin monto ---
    await page.evaluate((rows) => { sb = window.__buildMock(rows); }, [{amount:30000, paid_on:hoy},{amount:null, paid_on:hoy},{amount:null, paid_on:hoy}]);
    await page.evaluate(() => renderRevenueSummary());
    await page.waitForTimeout(150);
    body = await page.evaluate(() => document.getElementById('revenueSummaryBody').innerHTML);
    console.log('Resumen con mezcla:', body);
    assert.ok(body.includes('30.000') || body.includes('30,000'), 'Debería sumar solo el pago con monto (30.000)');
    assert.ok(body.includes('3 pagos'), 'El conteo debería incluir los 3 pagos (con y sin monto)');
    assert.ok(body.includes('2 sin monto'), 'Debería aclarar cuántos quedaron sin monto especificado');

    // --- 4. Pagos de OTRO mes no se cuentan (filtro de fecha real) ---
    const otroMes = await page.evaluate(() => {
      const d = new Date(); d.setMonth(d.getMonth()-2);
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-15`;
    });
    await page.evaluate((rows) => { sb = window.__buildMock(rows); }, [{amount:30000, paid_on:hoy},{amount:999999, paid_on:otroMes}]);
    await page.evaluate(() => renderRevenueSummary());
    await page.waitForTimeout(150);
    body = await page.evaluate(() => document.getElementById('revenueSummaryBody').innerHTML);
    console.log('Resumen excluyendo otro mes:', body);
    assert.ok(body.includes('30.000') || body.includes('30,000'), 'Debería sumar solo el pago de este mes (30.000)');
    assert.ok(!body.includes('999.999') && !body.includes('999,999'), 'El pago de hace 2 meses NO debería contarse');
    assert.ok(body.includes('1 pago') && !body.includes('2 pagos'), 'El conteo debería ser 1, no 2 (el de otro mes queda afuera)');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — revenue-summary: se oculta sin pagos, suma solo lo que tiene monto, y aclara los pagos sin monto en el conteo.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
