'use strict';
// Test de regresión del reporte real con captura: "¿cómo sé de quién son los
// mensajes?" — 3 alumnos reales aparecían como "Alumno" genérico en la lista
// de Mensajes. Causa raíz: se registraron ANTES del fix de "el formulario de
// registro no pedía el nombre" (ver signup-flow.js) — ese fix solo corrige
// registros NUEVOS, los viejos quedan con profiles.full_name null para
// siempre, sin ninguna forma de corregirlo desde la app. Cubre:
// 1. Lista de Alumnos, lista de Mensajes y título del hilo caen a mostrar el
//    EMAIL (no "Alumno" genérico) cuando full_name es null.
// 2. El coach puede editar el nombre de un alumno directo desde "Mis
//    Alumnos", y el update usa el mismo patrón seguro .eq('id',...)
//    .eq('coach_id',...) que el resto de las acciones sobre un alumno.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8152;

function buildMockFn(){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){
        if(table==='profiles') return { data: { id:'a1', full_name:null, email:'daniel@test.com' }, error:null };
        return { data: null, error: null };
      },
      async insert(row){ return { data: [{ id:'mock', ...row }], error: null }; },
      update(row){
        window.__calls.push(['update', table, row]);
        const chainObj = { eq(field, val){ window.__calls.push(['eq', field, val]); return chainObj; }, then(resolve){ resolve({ data: null, error: null }); } };
        return chainObj;
      },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table==='profiles') return resolve({ data: [{ id:'a1', full_name:null, email:'daniel@test.com', role:'athlete', coach_id:'coach-1', plan:'tracking', last_payment_date:null, created_at:'2026-01-01', trial_ends_at:null }], error: null });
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
      window.__calls = [];
      sb = window.__buildMock();
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('athletes');
    });
    await page.waitForTimeout(300);

    // --- 1. Fallbacks a email (nunca "Alumno" genérico) ---
    const nameDisplay = await page.evaluate(() => document.getElementById('athleteNameDisplay_a1').textContent);
    console.log('Nombre en Alumnos (sin full_name):', nameDisplay);
    assert.strictEqual(nameDisplay, 'daniel@test.com', 'Debería mostrar el email, no "Alumno"');

    await page.evaluate(() => showView('messages'));
    await page.waitForTimeout(300);
    const convHtml = await page.evaluate(() => document.getElementById('messagesConversationsList').innerHTML);
    assert.ok(convHtml.includes('daniel@test.com'), 'La lista de conversaciones debería mostrar el email');
    assert.ok(!convHtml.includes('>Alumno<'), 'La lista de conversaciones no debería mostrar "Alumno" genérico');

    await page.evaluate(() => openMessageThread('a1'));
    await page.waitForTimeout(300);
    const threadTitle = await page.evaluate(() => document.getElementById('messagesThreadTitle').textContent);
    assert.strictEqual(threadTitle, 'daniel@test.com', 'El título del hilo debería mostrar el email, no quedar vacío ni "Alumno"');

    // --- 2. Editar el nombre, update seguro ---
    await page.evaluate(() => { showView('athletes'); });
    await page.waitForTimeout(200);
    await page.evaluate(() => toggleEditAthleteName('a1'));
    await page.evaluate(() => { document.getElementById('athleteNameInput_a1').value = 'Daniel Rojas'; });
    await page.evaluate(() => saveAthleteName('a1', document.querySelector('button[onclick="saveAthleteName(\'a1\', this)"]')));
    await page.waitForTimeout(300);
    const updateCall = await page.evaluate(() => window.__calls.find(c => c[0]==='update'));
    const eqCalls = await page.evaluate(() => window.__calls.filter(c => c[0]==='eq').map(c=>[c[1],c[2]]));
    console.log('Update:', JSON.stringify(updateCall), '| filtros:', JSON.stringify(eqCalls));
    assert.ok(updateCall, 'No se encontró el update de profiles');
    assert.strictEqual(updateCall[2].full_name, 'Daniel Rojas');
    assert.deepStrictEqual(eqCalls, [['id','a1'], ['coach_id','coach-1']], 'El update debería filtrar por id Y coach_id (mismo patrón seguro que el resto de la app)');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — athlete-name-fallback: sin nombre cae a email (nunca "Alumno" genérico), y el coach puede corregirlo con un update seguro.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
