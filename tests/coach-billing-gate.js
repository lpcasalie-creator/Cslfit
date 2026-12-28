'use strict';
// Multi-coach (plan: "CSL multi-coach: cobro por suscripción"). Cubre la
// pantalla de estado de cuenta de un coach (billingGateOverlay) y la
// tarjeta "Mi suscripción" en Ajustes:
//
// 1. _applyBillingGate(): un alumno, o un coach con billing_status
//    'none'/'trialing'/'active'/sin setear, NUNCA queda bloqueado.
// 2. _applyBillingGate(): 'pending_approval', 'trial_expired', 'past_due'
//    y 'canceled' sí bloquean, cada uno con su mensaje y botón correctos.
// 3. onLoggedIn(): si el coach está bloqueado, nunca se llega a mostrar
//    appRoot (la app de verdad) — solo la pantalla de estado.
// 4. _renderCoachBillingCard(): oculta para alumnos y para 'none'; para
//    'trialing' muestra "Ver planes" con la fecha de fin de prueba; para
//    'active' muestra "Gestionar mi suscripción" con el tramo contratado.
// 5. openBillingUpgradeOverlay()/renderBillingUpgradeTiers(): lista los 4
//    tramos en USD por default, y cambia a CLP al tocar el selector.
// 6. startCoachCheckout(): si el servidor devuelve error, avisa con un
//    toast y NO redirige; si devuelve una URL, redirige ahí.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8186;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    // --- 1. Nunca bloquea a un alumno, ni a un coach en 'none'/'trialing'/'active'/sin setear ---
    const caso1 = await page.evaluate(() => {
      const casosOk = [
        { role: 'athlete', billing_status: 'trial_expired' }, // un alumno nunca se bloquea por esto
        { role: 'coach', billing_status: 'none' },
        { role: 'coach', billing_status: 'trialing' },
        { role: 'coach', billing_status: 'active' },
        { role: 'coach' }, // sin billing_status seteado (coach de antes de la feature)
      ];
      return casosOk.map(p => _applyBillingGate(p));
    });
    assert.deepStrictEqual(caso1, [false, false, false, false, false], 'Ninguno de estos perfiles debería quedar bloqueado');

    // --- 2. Cada estado bloqueante muestra su pantalla correcta ---
    const caso2 = await page.evaluate(() => {
      const estados = ['pending_approval', 'trial_expired', 'past_due', 'canceled'];
      return estados.map(billing_status => {
        const gated = _applyBillingGate({ role: 'coach', billing_status });
        return {
          billing_status,
          gated,
          display: getComputedStyle(document.getElementById('billingGateOverlay')).display,
          title: document.getElementById('billingGateTitle').textContent,
          actionsHtml: document.getElementById('billingGateActions').innerHTML,
        };
      });
    });
    for(const r of caso2){
      assert.strictEqual(r.gated, true, `billing_status '${r.billing_status}' debería bloquear`);
      assert.strictEqual(r.display, 'flex', `La pantalla de estado debería mostrarse para '${r.billing_status}'`);
      assert.ok(r.title.length > 0, `Debería haber un título para '${r.billing_status}'`);
    }
    assert.strictEqual(caso2.find(r => r.billing_status === 'pending_approval').actionsHtml.trim(), '', '"pending_approval" no debería tener botón de acción (solo esperar)');
    assert.ok(/openBillingUpgradeOverlay/.test(caso2.find(r => r.billing_status === 'trial_expired').actionsHtml), '"trial_expired" debería ofrecer ver planes');
    assert.ok(/openBillingPortal/.test(caso2.find(r => r.billing_status === 'past_due').actionsHtml), '"past_due" debería ofrecer actualizar el método de pago');
    assert.ok(/openBillingUpgradeOverlay/.test(caso2.find(r => r.billing_status === 'canceled').actionsHtml), '"canceled" debería ofrecer reactivar');

    // --- 3. onLoggedIn(): un coach bloqueado nunca ve la app de verdad ---
    const caso3 = await page.evaluate(async () => {
      function chain(){ const api = { select(){return api;}, eq(){return api;}, async maybeSingle(){ return { data: { id:'c1', role:'coach', billing_status:'trial_expired' }, error:null }; } }; return api; }
      sb = { from: () => chain() };
      await onLoggedIn({ id: 'c1' });
      return {
        appRootDisplay: getComputedStyle(document.getElementById('appRoot')).display,
        authGateDisplay: getComputedStyle(document.getElementById('authGate')).display,
        gateDisplay: getComputedStyle(document.getElementById('billingGateOverlay')).display,
      };
    });
    assert.notStrictEqual(caso3.appRootDisplay, 'block', 'Un coach bloqueado no debería ver la app normal (appRoot)');
    assert.strictEqual(caso3.authGateDisplay, 'none', 'La pantalla de login sí debería ocultarse (ya inició sesión)');
    assert.strictEqual(caso3.gateDisplay, 'flex', 'Debería ver la pantalla de estado de cuenta');

    // --- 4a. _renderCoachBillingCard(): oculta para alumno y para 'none' ---
    const caso4a = await page.evaluate(() => {
      _renderCoachBillingCard({ role: 'athlete', billing_status: 'active' });
      const paraAlumno = getComputedStyle(document.getElementById('coachBillingCard')).display;
      _renderCoachBillingCard({ role: 'coach', billing_status: 'none' });
      const paraNone = getComputedStyle(document.getElementById('coachBillingCard')).display;
      return { paraAlumno, paraNone };
    });
    assert.strictEqual(caso4a.paraAlumno, 'none', 'Un alumno nunca debería ver la tarjeta de suscripción de coach');
    assert.strictEqual(caso4a.paraNone, 'none', 'Un coach "none" (de antes de la feature) no debería ver la tarjeta');

    // --- 4b. _renderCoachBillingCard(): 'trialing' y 'active' ---
    const caso4b = await page.evaluate(() => {
      _renderCoachBillingCard({ role: 'coach', billing_status: 'trialing', coach_trial_ends_at: '2027-01-15' });
      const trialing = { display: getComputedStyle(document.getElementById('coachBillingCard')).display, desc: document.getElementById('coachBillingDesc').textContent, btn: document.getElementById('coachBillingBtn').textContent };
      _renderCoachBillingCard({ role: 'coach', billing_status: 'active', billing_tier: '6_15', billing_currency: 'usd' });
      const active = { display: getComputedStyle(document.getElementById('coachBillingCard')).display, desc: document.getElementById('coachBillingDesc').textContent, btn: document.getElementById('coachBillingBtn').textContent };
      return { trialing, active };
    });
    assert.strictEqual(caso4b.trialing.display, 'block');
    assert.ok(/2027/.test(caso4b.trialing.desc) || /15/.test(caso4b.trialing.desc), `Debería mostrar la fecha de fin de prueba, salió: "${caso4b.trialing.desc}"`);
    assert.strictEqual(caso4b.trialing.btn, 'Ver planes');
    assert.strictEqual(caso4b.active.display, 'block');
    assert.ok(/6.15/.test(caso4b.active.desc) && /USD/.test(caso4b.active.desc), `Debería mostrar el tramo y la moneda contratados, salió: "${caso4b.active.desc}"`);
    assert.strictEqual(caso4b.active.btn, 'Gestionar mi suscripción');

    // --- 5. openBillingUpgradeOverlay()/renderBillingUpgradeTiers() ---
    const caso5 = await page.evaluate(() => {
      openBillingUpgradeOverlay();
      const usdHtml = document.getElementById('billingUpgradeList').innerHTML;
      document.getElementById('billingUpgradeCurrency').value = 'clp';
      renderBillingUpgradeTiers();
      const clpHtml = document.getElementById('billingUpgradeList').innerHTML;
      return { display: getComputedStyle(document.getElementById('billingUpgradeOverlay')).display, usdHtml, clpHtml };
    });
    assert.strictEqual(caso5.display, 'flex', 'openBillingUpgradeOverlay() debería mostrar el selector de planes');
    assert.ok(/US\$15/.test(caso5.usdHtml) && /US\$79/.test(caso5.usdHtml), 'En USD debería mostrar los 4 tramos (US$15...US$79)');
    assert.ok(/15\.000/.test(caso5.clpHtml) || /15000/.test(caso5.clpHtml), 'Al cambiar a CLP debería mostrar los montos en pesos');
    assert.ok((caso5.clpHtml.match(/Suscribirme/g) || []).length === 4, 'Debería haber un botón "Suscribirme" por cada uno de los 4 tramos');

    // --- 6a. startCoachCheckout(): error del servidor -> toast, sin redirigir ---
    const caso6a = await page.evaluate(async () => {
      const urlAntes = location.href;
      const origFetch = window.fetch;
      window.fetch = async () => ({ ok: false, json: async () => ({ error: 'no se pudo' }) });
      const btn = document.createElement('button');
      await startCoachCheckout('0_5', 'usd', btn);
      window.fetch = origFetch;
      return { cambioDeUrl: location.href !== urlAntes, btnDisabled: btn.disabled };
    });
    assert.strictEqual(caso6a.cambioDeUrl, false, 'Si el servidor devuelve error, no debería redirigir a ningún lado');
    assert.strictEqual(caso6a.btnDisabled, false, 'El botón debería quedar habilitado de nuevo tras el error');

    // --- 6b. startCoachCheckout(): éxito -> redirige a la URL de Stripe Checkout ---
    // sessionStorage (no una variable de window) porque la redirección recarga
    // la página entera y se perdería cualquier estado en memoria.
    await page.evaluate((port) => {
      window.fetch = async (url, opts) => {
        sessionStorage.setItem('__lastCheckoutCall', JSON.stringify({ url, body: JSON.parse(opts.body) }));
        return { ok: true, json: async () => ({ url: `http://127.0.0.1:${port}/?checkout=1` }) };
      };
      const btn = document.createElement('button');
      startCoachCheckout('16_30', 'clp', btn); // sin await: dispara la navegación
    }, PORT);
    await page.waitForURL('**/?checkout=1', { timeout: 5000 });
    const llamada = await page.evaluate(() => JSON.parse(sessionStorage.getItem('__lastCheckoutCall')));
    assert.strictEqual(llamada.url, '/.netlify/functions/create-checkout-session', 'Debería llamar al endpoint correcto');
    assert.strictEqual(llamada.body.tier, '16_30');
    assert.strictEqual(llamada.body.currency, 'clp');
    assert.ok(llamada.body.coachId, 'Debería mandar el id del coach');
    assert.ok(page.url().includes('checkout=1'), 'Debería haber redirigido a la URL que devolvió el servidor');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — coach-billing-gate: la pantalla de estado de cuenta bloquea solo a coaches en revisión/prueba vencida/problema de pago/cancelados, la tarjeta de "Mi suscripción" muestra el estado correcto, y elegir un plan redirige a Stripe Checkout.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
