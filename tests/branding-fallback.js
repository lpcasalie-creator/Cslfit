'use strict';
// Test de regresión del encabezado de marca (auditoría de "apertura/primera
// vista"). Hallazgo real: un alumno sin coach vinculado (coach_id null —
// pasa de verdad con "Sacar de mi lista", que pone coach_id en null a
// propósito, o con una cuenta huérfana creada por "Entrar con link al
// correo" sin código de invitación) mostraba su PROPIO nombre como si fuera
// su coach: "DANIEL" como nombre de marca en el encabezado, "Coach Daniel"
// como subtítulo — porque brandProfile caía de vuelta al perfil del propio
// alumno, y brand_name/brand_handle/etc. son campos que solo tienen sentido
// en el perfil de un COACH.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8146;

function buildMockFn(athleteProfile, coachProfile){
  function chain(table){
    let lastEqId = null;
    const api = {
      select(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      eq(field, val){ if(field === 'id') lastEqId = val; return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){
        if(table !== 'profiles') return { data: null, error: null };
        if(lastEqId === 'a1') return { data: athleteProfile, error: null };
        return { data: coachProfile, error: null };
      },
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){ resolve({ data: [], error: null }); },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

async function checkBranding(page, athleteProfile, coachProfile){
  await page.evaluate(({ athleteProfile, coachProfile }) => {
    sb = window.__buildMock(athleteProfile, coachProfile);
  }, { athleteProfile, coachProfile });
  await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'test@test.com' }); });
  await page.waitForTimeout(150);
  return page.evaluate(() => ({
    brand: document.getElementById('appHeaderBrand').textContent,
    sub: document.getElementById('appHeaderSub').textContent,
  }));
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });

    const sinCoach = await checkBranding(page,
      { id: 'a1', role: 'athlete', plan: 'tracking', full_name: 'Daniel', coach_id: null }, null);
    console.log('Alumno sin coach vinculado:', JSON.stringify(sinCoach));
    assert.strictEqual(sinCoach.brand, 'CSL TRAINING', 'Sin coach vinculado debería quedar el default "CSL TRAINING", no el nombre del alumno');
    assert.ok(!sinCoach.sub.includes('Daniel'), 'El subtítulo no debería mencionar al propio alumno como si fuera su coach');
    assert.ok(sinCoach.sub.includes('Luis Casali'), 'Sin coach vinculado debería quedar el default "Coach Luis Casali"');

    const conCoach = await checkBranding(page,
      { id: 'a1', role: 'athlete', plan: 'coached', full_name: 'Daniel', coach_id: 'coach-1' },
      { full_name: 'Luis', brand_name: null, brand_handle: '@luis_casali', brand_credentials: 'CF-L3', brand_tagline: null, brand_color: null });
    console.log('Alumno con coach vinculado:', JSON.stringify(conCoach));
    assert.strictEqual(conCoach.brand, 'Luis', 'Con coach vinculado debería mostrar el nombre del COACH como marca');
    assert.ok(conCoach.sub.includes('Coach Luis'), 'Con coach vinculado el subtítulo debería decir "Coach Luis"');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — branding-fallback: alumno sin coach muestra el default de la app, alumno con coach muestra la marca de SU coach, nunca la suya propia.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
