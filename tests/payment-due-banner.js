'use strict';
// Test de regresión del aviso de pago en Home del alumno (pedido: "sistema de
// aviso... en 14 días vence tu plan, avisar cuando se venció"). Mismo
// criterio "recordatorio, no bloqueo" que homeTrialCard (ver trial-feature.js)
// — se basa en last_payment_date + 30 días. Cubre:
// 1. Umbrales de visibilidad: no se muestra con sobra (16+ días), se muestra
//    a 14 días, el día que vence, y ya vencido.
// 2. No se muestra si el alumno nunca pagó (evita una alarma falsa el día 1).
// 3. No se muestra si el alumno no tiene coach (standalone, nadie a quién avisar).
// 4. "Avisarle a mi coach" manda un mensaje por el chat existente.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8154;

function buildMockFn(profile){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){
        if(table === 'profiles') return { data: profile, error: null };
        return { data: null, error: null };
      },
      async insert(row){
        window.__calls.push(['insert', table, row]);
        return { data: [{ id: 'mock-id', ...row }], error: null };
      },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){ resolve({ data: [], error: null }); },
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

    const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const lastPaymentDaysAgo = (n) => { const d = new Date(); d.setDate(d.getDate()-n); return fmtDate(d); };

    // --- 1. Umbrales de visibilidad (alumno con coach) ---
    const casos = [
      { diasDesdePago: 10, esperaVisible: false, nombre: '20 días para vencer (sobra)' }, // vence en 20d
      { diasDesdePago: 16, esperaVisible: true,  nombre: '14 días para vencer' },          // vence en 14d
      { diasDesdePago: 30, esperaVisible: true,  nombre: 'vence hoy' },                     // vence en 0d
      { diasDesdePago: 45, esperaVisible: true,  nombre: 'vencido hace 15 días' },          // vence en -15d
    ];
    for(const caso of casos){
      const profile = { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:'coach-1', trial_ends_at:null, last_payment_date: lastPaymentDaysAgo(caso.diasDesdePago) };
      await page.evaluate((p) => { window.__calls=[]; sb = window.__buildMock(p); }, profile);
      await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
      await page.waitForTimeout(150);
      const visible = await page.evaluate(() => getComputedStyle(document.getElementById('homePaymentCard')).display !== 'none');
      console.log(`Caso "${caso.nombre}": visible=${visible} (esperado ${caso.esperaVisible})`);
      assert.strictEqual(visible, caso.esperaVisible, `Caso "${caso.nombre}" — visibilidad incorrecta del aviso de pago`);
    }

    // --- 2. Nunca pagó: no se muestra (evita alarma falsa el día 1) ---
    await page.evaluate((p) => { sb = window.__buildMock(p); }, { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:'coach-1', trial_ends_at:null, last_payment_date:null });
    await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
    await page.waitForTimeout(150);
    const visibleSinPago = await page.evaluate(() => getComputedStyle(document.getElementById('homePaymentCard')).display !== 'none');
    assert.strictEqual(visibleSinPago, false, 'Sin pago nunca registrado, el aviso no debería mostrarse (ya lo ve el coach en Mis Alumnos)');

    // --- 3. Sin coach (standalone): no se muestra aunque esté vencido ---
    await page.evaluate((p) => { sb = window.__buildMock(p); }, { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:null, trial_ends_at:null, last_payment_date: lastPaymentDaysAgo(45) });
    await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
    await page.waitForTimeout(150);
    const visibleSinCoach = await page.evaluate(() => getComputedStyle(document.getElementById('homePaymentCard')).display !== 'none');
    assert.strictEqual(visibleSinCoach, false, 'Sin coach vinculado, el aviso no debería mostrarse (nadie a quién avisar)');

    // --- 4. Texto correcto y "Avisarle a mi coach" manda mensaje ---
    await page.evaluate((p) => { window.__calls=[]; sb = window.__buildMock(p); }, { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:'coach-1', trial_ends_at:null, last_payment_date: lastPaymentDaysAgo(45) });
    await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
    await page.waitForTimeout(150);
    const title = await page.evaluate(() => document.getElementById('homePaymentTitle').textContent);
    console.log('Título del aviso vencido:', title);
    assert.ok(title.includes('venció hace 15'), `El texto debería decir "venció hace 15 días", llegó: "${title}"`);
    await page.evaluate(() => requestPaymentFollowup(document.querySelector('button[onclick="requestPaymentFollowup(this)"]')));
    await page.waitForTimeout(200);
    const msgInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='messages'));
    assert.ok(msgInsert, 'Debería mandar un mensaje al coach por el chat existente');
    assert.strictEqual(msgInsert[2].athlete_id, 'a1');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — payment-due-banner: umbrales de 14 días correctos, sin alarmas falsas (nunca pagó / sin coach), y el botón avisa al coach.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
