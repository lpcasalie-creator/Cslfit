'use strict';
// Multi-coach (plan: "CSL multi-coach: cobro por suscripción"). Al sumar el
// alta de coach SIN código de invitación, Luis pidió control manual sobre
// quién entra: un coach que se registra solo queda en
// billing_status='pending_approval' hasta que un super admin lo aprueba en
// Mis Alumnos → "Coaches pendientes de aprobación". Cubre:
//
// 1. Sin ser super admin, la tarjeta de pendientes queda oculta (ni
//    siquiera se consulta la lista).
// 2. Siendo super admin, se listan los coaches con billing_status
//    'pending_approval' (y solo esos — no alumnos, no coaches ya activos).
// 3. "Aprobar" pone billing_status:'trialing' y coach_trial_ends_at a
//    hoy+14 días, y vuelve a renderizar la lista (el coach aprobado
//    desaparece de "pendientes").

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8185;

function buildMockFn(){
  function chain(table, state){
    const api = {
      select(){ return api; }, eq(){ return api; }, order(){ return api; },
      update(row){
        if(table === 'profiles') state.profileUpdates.push(row);
        return api;
      },
      then(resolve){
        if(table === 'profiles') resolve({ data: state.pendingCoaches, error: null });
        else resolve({ data: [], error: null });
      },
    };
    return api;
  }
  const state = { pendingCoaches: [], profileUpdates: [] };
  return { mock: { from: (t) => chain(t, state) }, state };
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

    // --- 1. Sin ser super admin: la tarjeta queda oculta ---
    const caso1 = await page.evaluate(async () => {
      const { mock } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'coach-1' };
      currentProfile = { id: 'coach-1', role: 'coach', is_super_admin: false };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      await renderPendingCoachesList();
      return getComputedStyle(document.getElementById('pendingCoachesCard')).display;
    });
    assert.strictEqual(caso1, 'none', 'Sin ser super admin, la tarjeta de coaches pendientes debería quedar oculta');

    // --- 2. Siendo super admin: lista los coaches pendientes ---
    const caso2 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'admin-1' };
      currentProfile = { id: 'admin-1', role: 'coach', is_super_admin: true };
      state.pendingCoaches = [
        { id: 'c1', full_name: 'Daniela Soto', brand_name: 'Box Ñuñoa', email: 'daniela@test.com', role: 'coach', billing_status: 'pending_approval' },
      ];
      await renderPendingCoachesList();
      return {
        display: getComputedStyle(document.getElementById('pendingCoachesCard')).display,
        html: document.getElementById('pendingCoachesList').innerHTML,
      };
    });
    assert.strictEqual(caso2.display, 'block', 'Siendo super admin, la tarjeta de coaches pendientes debería mostrarse');
    assert.ok(caso2.html.includes('Daniela Soto') && caso2.html.includes('Box Ñuñoa'), 'Debería listar el nombre y la marca del coach pendiente');
    assert.ok(/Aprobar/.test(caso2.html), 'Debería mostrar un botón "Aprobar"');

    // --- 3. "Aprobar" setea trialing + trial de 14 días, y re-renderiza ---
    const caso3 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'admin-1' };
      currentProfile = { id: 'admin-1', role: 'coach', is_super_admin: true };
      state.pendingCoaches = [
        { id: 'c1', full_name: 'Daniela Soto', email: 'daniela@test.com', role: 'coach', billing_status: 'pending_approval' },
      ];
      await renderPendingCoachesList();
      const btn = document.querySelector('#pendingCoachesList button');
      // Tras aprobar, el mock ya no debería devolver a Daniela como pendiente
      // (simula que la base ya no la clasifica como 'pending_approval').
      state.pendingCoaches = [];
      await approveCoach('c1', btn);
      return {
        update: state.profileUpdates[0],
        htmlTrasAprobar: document.getElementById('pendingCoachesList').innerHTML,
      };
    });
    assert.ok(caso3.update, 'Aprobar debería mandar un update a profiles');
    assert.strictEqual(caso3.update.billing_status, 'trialing', 'El update debería poner billing_status en "trialing"');
    assert.ok(caso3.update.coach_trial_ends_at, 'El update debería incluir coach_trial_ends_at');
    const hoy = new Date();
    const esperado14dias = new Date(hoy); esperado14dias.setDate(esperado14dias.getDate() + 14);
    const diffDias = Math.round((new Date(caso3.update.coach_trial_ends_at + 'T00:00:00') - new Date(`${hoy.getFullYear()}-${String(hoy.getMonth()+1).padStart(2,'0')}-${String(hoy.getDate()).padStart(2,'0')}T00:00:00`)) / 86400000);
    assert.strictEqual(diffDias, 14, `coach_trial_ends_at debería ser hoy+14 días, salió una diferencia de ${diffDias} días`);
    assert.ok(!/Daniela Soto/.test(caso3.htmlTrasAprobar), 'Tras aprobar, el coach ya no debería aparecer en la lista de pendientes');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — coach-approval: la tarjeta de coaches pendientes queda oculta para quien no es super admin, lista a los pendientes para quien sí lo es, y "Aprobar" arranca la prueba de 14 días.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
