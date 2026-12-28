'use strict';
// Multi-coach (última pieza del plan): alta de coach SIN código de
// invitación (signUpAsCoach), mismo patrón que signUpWithCode() pero en vez
// de validate_invite_code/consume_invite_code llama al RPC nuevo
// request_coach_signup. Cubre:
//
// 1. Sin sesión activa (requiere confirmar email): igual llama a
//    request_coach_signup con el id recién creado — no espera a que haya
//    sesión (mismo motivo que signUpWithCode: el RPC recibe el id como
//    parámetro justamente porque todavía puede no haber sesión).
// 2. Con sesión activa inmediata: llama a onLoggedIn(), que a su vez debería
//    mostrar la pantalla de "cuenta en revisión" (billing_status quedó en
//    'pending_approval').
// 3. Validación de campos obligatorios (nombre/email/password) — sin
//    nombre, ni siquiera intenta el signUp.
// 4. Si request_coach_signup falla, avisa con un error en vez de fingir que
//    salió bien.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8187;

function buildMockFn({ withSession, rpcOk }){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){
        if(table === 'profiles') return { data: { id: 'coach-nuevo', role: 'coach', billing_status: 'pending_approval', full_name: 'Nueva Coach' }, error: null };
        return { data: null, error: null };
      },
      update(){ return api; },
      then(resolve){ resolve({ data: [], error: null }); },
    };
    return api;
  }
  window.__calls = { signUpArgs: null, rpcArgs: null };
  return {
    auth: {
      signUp: async (args) => {
        window.__calls.signUpArgs = args;
        return {
          data: { user: { id: 'coach-nuevo' }, session: withSession ? { user: { id: 'coach-nuevo' } } : null },
          error: null,
        };
      },
    },
    rpc: async (fn, args) => {
      if(fn === 'request_coach_signup'){
        window.__calls.rpcArgs = args;
        return rpcOk ? { data: true, error: null } : { data: false, error: { message: 'no se pudo' } };
      }
      return { data: null, error: null };
    },
    from: (t) => chain(t),
  };
}

async function fillAndSubmit(page, { name, brand, email, password }){
  await page.evaluate(({ name, brand, email, password }) => {
    document.getElementById('coachSignupName').value = name;
    document.getElementById('coachSignupBrand').value = brand;
    document.getElementById('coachSignupEmail').value = email;
    document.getElementById('coachSignupPassword').value = password;
  }, { name, brand, email, password });
  await page.evaluate(() => signUpAsCoach());
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.addInitScript(buildMockFn.toString() + '\nwindow.__buildMock = buildMockFn;');
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
    await page.evaluate(() => {
      document.getElementById('authCoachSignup').style.display = 'block';
      document.getElementById('authStep1').style.display = 'none';
    });

    // --- 1. Sin sesión activa: llama a request_coach_signup igual, con los datos correctos ---
    await page.evaluate(() => { sb = window.__buildMock({ withSession: false, rpcOk: true }); });
    await fillAndSubmit(page, { name: 'Daniela Soto', brand: 'Box Ñuñoa', email: 'daniela@test.com', password: '123456' });
    const caso1 = await page.evaluate(() => ({
      rpcArgs: window.__calls.rpcArgs,
      wantsRoleEnMetadatos: window.__calls.signUpArgs.options.data.wants_role,
      msg: document.getElementById('coachSignupMsg').textContent,
      appRootDisplay: getComputedStyle(document.getElementById('appRoot')).display,
    }));
    assert.strictEqual(caso1.wantsRoleEnMetadatos, 'coach', 'wants_role debería viajar en los metadatos del signUp');
    assert.deepStrictEqual(caso1.rpcArgs, { p_user: 'coach-nuevo', p_full_name: 'Daniela Soto', p_brand_name: 'Box Ñuñoa' }, 'request_coach_signup debería recibir el id recién creado + nombre + marca');
    assert.ok(/revisa tu correo/i.test(caso1.msg), `Sin sesión debería pedir confirmar el correo, salió: "${caso1.msg}"`);
    assert.notStrictEqual(caso1.appRootDisplay, 'block', 'Sin sesión activa todavía, no debería haber entrado a la app');

    // --- 2. Con sesión activa: entra, y queda bloqueado en la pantalla de revisión ---
    await page.evaluate(() => {
      sb = window.__buildMock({ withSession: true, rpcOk: true });
      document.getElementById('authCoachSignup').style.display = 'block';
    });
    await fillAndSubmit(page, { name: 'Pedro Marín', brand: '', email: 'pedro@test.com', password: '123456' });
    const caso2 = await page.evaluate(() => ({
      rpcArgs: window.__calls.rpcArgs,
      gateDisplay: getComputedStyle(document.getElementById('billingGateOverlay')).display,
      gateTitle: document.getElementById('billingGateTitle').textContent,
    }));
    assert.strictEqual(caso2.rpcArgs.p_brand_name, null, 'Sin marca, debería mandar null (no string vacío)');
    assert.strictEqual(caso2.gateDisplay, 'flex', 'Con sesión activa, debería entrar y ver la pantalla de "cuenta en revisión" (billing_status pending_approval)');
    assert.ok(/revisión/i.test(caso2.gateTitle), `El título debería hablar de revisión, salió: "${caso2.gateTitle}"`);

    // --- 3. Validación: sin nombre, no llama a signUp ---
    await page.evaluate(() => {
      sb = window.__buildMock({ withSession: false, rpcOk: true });
      window.__calls.signUpArgs = null;
      document.getElementById('billingGateOverlay').style.display = 'none';
      document.getElementById('authCoachSignup').style.display = 'block';
    });
    await fillAndSubmit(page, { name: '', brand: '', email: 'sin-nombre@test.com', password: '123456' });
    const caso3 = await page.evaluate(() => window.__calls.signUpArgs);
    assert.strictEqual(caso3, null, 'Sin nombre no debería llamar a signUp');

    // --- 4. request_coach_signup falla -> avisa con error, no finge éxito ---
    await page.evaluate(() => { sb = window.__buildMock({ withSession: false, rpcOk: false }); });
    await fillAndSubmit(page, { name: 'Carla Ruiz', brand: '', email: 'carla@test.com', password: '123456' });
    const caso4 = await page.evaluate(() => document.getElementById('coachSignupMsg').textContent);
    assert.ok(/problema al activarla/i.test(caso4), `Si el RPC falla, debería avisar del problema, salió: "${caso4}"`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — coach-signup: signUpAsCoach() llama a request_coach_signup con los datos correctos (con o sin sesión activa), valida los campos obligatorios, y avisa si el RPC falla.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
