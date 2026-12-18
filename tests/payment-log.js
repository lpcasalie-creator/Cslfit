'use strict';
// Test de regresión del historial de pagos (pedido: "ver cómo llevo el
// registro de sus pagos" — last_payment_date solo guardaba la ÚLTIMA fecha,
// sin historial). Cubre:
// 1. "Marcar pagado hoy" (ya existía) también inserta una fila mínima en
//    payment_log, no solo escribe last_payment_date.
// 2. "+ con detalle" guarda monto/método/nota en payment_log, y actualiza
//    last_payment_date SOLO si la fecha del pago es la más reciente (no
//    sobrescribe un pago más nuevo con uno cargado después, con fecha vieja).
// 3. El historial se lista correctamente (monto formateado, método, nota).
// 4. Borrar un pago del historial funciona, con el mismo patrón seguro
//    .eq('id',...).eq('coach_id',...) que el resto de la app.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8153;

function buildMockFn(){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){
        window.__calls.push(['insert', table, row]);
        const full = { id: 'pay-'+(window.__extra[table]||[]).length, ...row };
        window.__extra[table] = window.__extra[table] || [];
        window.__extra[table].push(full);
        return { data: [full], error: null };
      },
      update(row){
        const chainObj = {
          eq(field, val){ window.__calls.push(['eq', field, val]); return chainObj; },
          then(resolve){ window.__calls.push(['update', table, row]); resolve({ data: null, error: null }); },
        };
        return chainObj;
      },
      async upsert(row){ return { data: [row], error: null }; },
      delete(){
        return { eq(field, val){
          window.__calls.push(['delete-eq', field, val]);
          return { eq(field2, val2){
            window.__calls.push(['delete-eq', field2, val2]);
            window.__extra[table] = (window.__extra[table]||[]).filter(r=>r.id!==val);
            return { then(resolve){ resolve({ data: null, error: null }); } };
          } };
        } };
      },
      then(resolve){
        if(table === 'profiles') return resolve({ data: [window.__athlete], error: null });
        if(table === 'payment_log') return resolve({ data: (window.__extra['payment_log']||[]).slice().sort((a,b)=> b.paid_on.localeCompare(a.paid_on)), error: null });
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
      window.__calls = []; window.__extra = {};
      window.__athlete = { id:'a1', full_name:'Daniel', email:'daniel@test.com', role:'athlete', coach_id:'coach-1', plan:'tracking', last_payment_date:null, created_at:'2026-01-01', trial_ends_at:null };
      sb = window.__buildMock();
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('athletes');
    });
    await page.waitForTimeout(250);

    // --- 1. "Marcar pagado hoy" también deja una fila en payment_log ---
    await page.evaluate(() => { window.confirm = () => true; });
    await page.evaluate(() => markPaidToday('a1'));
    await page.waitForTimeout(200);
    const quickInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='payment_log'));
    console.log('Insert rápido (marcar pagado hoy):', JSON.stringify(quickInsert));
    assert.ok(quickInsert, 'markPaidToday debería insertar también en payment_log');
    assert.strictEqual(quickInsert[2].coach_id, 'coach-1');
    assert.strictEqual(quickInsert[2].athlete_id, 'a1');

    // --- 2. "+ con detalle" guarda monto/método/nota, y SÍ actualiza
    //        last_payment_date porque el alumno nunca había pagado ---
    await page.evaluate(() => {
      window.__calls = [];
      togglePaymentDetailForm('a1');
      document.getElementById('paymentDate_a1').value = '2026-12-01';
      document.getElementById('paymentAmount_a1').value = '30000';
      document.getElementById('paymentMethod_a1').value = 'transferencia';
      document.getElementById('paymentNote_a1').value = 'mes de diciembre';
    });
    await page.evaluate(() => savePaymentDetail('a1', document.querySelector('button[onclick="savePaymentDetail(\'a1\', this)"]')));
    await page.waitForTimeout(200);
    const detailInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='payment_log' && c[2].amount===30000));
    console.log('Insert con detalle:', JSON.stringify(detailInsert));
    assert.ok(detailInsert, 'No se encontró el insert con detalle en payment_log');
    assert.strictEqual(detailInsert[2].method, 'transferencia');
    assert.strictEqual(detailInsert[2].note, 'mes de diciembre');
    assert.strictEqual(detailInsert[2].paid_on, '2026-12-01');
    const profileUpdate = await page.evaluate(() => window.__calls.find(c => c[0]==='update' && c[1]==='profiles'));
    assert.ok(profileUpdate, 'Debería actualizar last_payment_date (el alumno nunca había pagado)');
    assert.strictEqual(profileUpdate[2].last_payment_date, '2026-12-01');

    // --- 3. Historial se lista con monto/método/nota ---
    await page.evaluate(() => toggleAthletePaymentHistory('a1'));
    await page.waitForTimeout(200);
    const historyHtml = await page.evaluate(() => document.getElementById('paymentHistory_a1').innerHTML);
    console.log('Historial de pagos:', historyHtml);
    assert.ok(historyHtml.includes('2026-12-01'), 'El historial debería mostrar la fecha del pago con detalle');
    assert.ok(historyHtml.includes('30.000') || historyHtml.includes('30000'), 'El historial debería mostrar el monto');
    assert.ok(historyHtml.includes('Transferencia'), 'El historial debería mostrar el método legible');
    assert.ok(historyHtml.includes('mes de diciembre'), 'El historial debería mostrar la nota');

    // --- 4. No sobrescribe last_payment_date con una fecha más vieja ---
    await page.evaluate(() => {
      window.__calls = [];
      window.__athlete.last_payment_date = '2026-12-01'; // simula que ya quedó seteado por el paso anterior
      _coachAthletesCache = [window.__athlete];
      document.getElementById('paymentDate_a1').value = '2026-11-01'; // un pago viejo cargado después
      document.getElementById('paymentAmount_a1').value = '';
      document.getElementById('paymentMethod_a1').value = 'efectivo';
      document.getElementById('paymentNote_a1').value = '';
    });
    await page.evaluate(() => savePaymentDetail('a1', document.querySelector('button[onclick="savePaymentDetail(\'a1\', this)"]')));
    await page.waitForTimeout(200);
    const shouldNotUpdate = await page.evaluate(() => window.__calls.find(c => c[0]==='update' && c[1]==='profiles'));
    assert.ok(!shouldNotUpdate, 'No debería actualizar last_payment_date con una fecha más vieja que la ya registrada');

    // --- 5. Borrar un pago, mismo patrón seguro id + coach_id ---
    const idToDelete = await page.evaluate(() => (window.__extra['payment_log']||[])[0].id);
    await page.evaluate((id) => {
      window.confirm = () => true;
      return delAthletePayment(id, 'a1');
    }, idToDelete);
    await page.waitForTimeout(200);
    const deleteEqCalls = await page.evaluate(() => window.__calls.filter(c => c[0]==='delete-eq'));
    console.log('Filtros del borrado:', JSON.stringify(deleteEqCalls));
    assert.deepStrictEqual(deleteEqCalls.map(c=>c[1]), ['id', 'coach_id'], 'El borrado debería filtrar por id Y coach_id');
    const historyAfterDelete = await page.evaluate(() => document.getElementById('paymentHistory_a1').innerHTML);
    assert.ok(!historyAfterDelete.includes(idToDelete), 'El pago borrado no debería seguir en el historial');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — payment-log: marcar pagado hoy deja rastro, el detalle guarda bien, no pisa una fecha más nueva, y el borrado es seguro.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
