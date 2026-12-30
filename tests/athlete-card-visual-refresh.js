'use strict';
// Pedido de Luis ("mejorar el aspecto visual... más amigable e interactivo",
// con capturas de apps de referencia como inspiración, no para copiar
// literal). Primer pulido visual en "Mis Alumnos": anillo de cumplimiento
// (conic-gradient, sin canvas ni librería nueva) en vez de barra plana, y
// tarjetas con acento de color (rojo/ámbar/verde) + pills compactas en vez
// de 4 líneas de texto apiladas por alumno. Cubre:
//
// 1. El anillo de cumplimiento muestra el % correcto adentro.
// 2. Cada tarjeta de alumno tiene el acento de color correcto según su
//    estado (rojo: sin pago/atrasado/inactivo; ámbar: por vencer; verde: al
//    día y activo).
// 3. La info de pago/actividad se ve como pills (clase .status-pill), no
//    como líneas de texto sueltas.
// 4. El nombre del alumno sigue en el mismo id de siempre (compatibilidad
//    con el resto de la app: edición de nombre, mensajes, etc.).

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8215;

function buildMockFn(profiles, recentScoreUserIds){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){ return { data: [{ id: 'mock', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'profiles') return resolve({ data: profiles, error: null });
        if(table === 'scores'){
          const now = new Date().toISOString();
          return resolve({ data: recentScoreUserIds.map(id => ({ user_id: id, created_at: now })), error: null });
        }
        resolve({ data: [], error: null });
      },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}
function mkProfile(id, name, last_payment_date){
  return { id, full_name: name, email: `${id}@test.com`, role: 'athlete', coach_id: 'coach-1', plan: 'coached', last_payment_date, created_at: '2026-01-01', trial_ends_at: null };
}
function daysAgoStr(n){ const d = new Date(); d.setDate(d.getDate()-n); return d.toISOString().slice(0,10); }

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });

    const profiles = [
      mkProfile('a1', 'Daniel Rojas', daysAgoStr(5)),   // al día, activo -> verde
      mkProfile('a2', 'Camila Soto', daysAgoStr(25)),   // por vencer, activo -> ámbar
      mkProfile('a3', 'Pedro Alvarez', daysAgoStr(35)), // atrasado, inactivo -> rojo
    ];
    const recentScoreUserIds = ['a1', 'a2']; // a3 sin actividad reciente

    const result = await page.evaluate(async ({ profiles, recentScoreUserIds }) => {
      sb = window.__buildMock(profiles, recentScoreUserIds);
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      await renderAthletesList();
      const ring = document.querySelector('#athletesList .ring-meter-inner');
      const cards = Array.from(document.querySelectorAll('.athlete-card')).map(c => ({
        name: c.querySelector('b[id^="athleteNameDisplay_"]').textContent,
        borderLeftColor: getComputedStyle(c).borderLeftColor,
        pillCount: c.querySelectorAll('.status-pill').length,
      }));
      return { ringText: ring ? ring.textContent : null, cards };
    }, { profiles, recentScoreUserIds });

    // --- 1. El anillo muestra el % correcto (2 de 3 cumplieron = 67%) ---
    assert.strictEqual(result.ringText, '67%', `caso 1: el anillo debería mostrar 67%, salió: ${result.ringText}`);

    // --- 2. Acentos de color correctos por estado ---
    const byName = {}; result.cards.forEach(c => { byName[c.name] = c; });
    assert.strictEqual(byName['Daniel Rojas'].borderLeftColor, 'rgb(143, 214, 148)', 'caso 2: Daniel (al día, activo) debería tener acento verde');
    assert.strictEqual(byName['Camila Soto'].borderLeftColor, 'rgb(232, 209, 106)', 'caso 2: Camila (por vencer) debería tener acento ámbar');
    assert.strictEqual(byName['Pedro Alvarez'].borderLeftColor, 'rgb(255, 140, 140)', 'caso 2: Pedro (atrasado e inactivo) debería tener acento rojo');

    // --- 3. La info de estado se ve como pills, no como líneas sueltas ---
    result.cards.forEach(c => assert.ok(c.pillCount >= 2, `caso 3: ${c.name} debería tener al menos 2 pills de estado (pago + actividad), tuvo ${c.pillCount}`));

    // --- 4. El id de nombre de siempre sigue intacto (compatibilidad) ---
    assert.strictEqual(byName['Daniel Rojas'].name, 'Daniel Rojas', 'caso 4: el nombre debería leerse igual que siempre desde athleteNameDisplay_');

    assert.strictEqual(pageErrors.length, 0, 'no debería haber errores JS en la página: ' + pageErrors.join('; '));
    console.log('OK — athlete-card-visual-refresh: el anillo de cumplimiento y las tarjetas de alumno con acento de color + pills funcionan, sin romper nada de lo que ya dependía del id del nombre.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
