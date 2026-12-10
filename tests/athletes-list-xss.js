'use strict';
// Test de regresión: el nombre del alumno (full_name) es texto libre que el
// propio alumno elige al registrarse — nunca se debe interpretar como HTML
// en la lista de Alumnos del coach (renderAthletesList). Se encontró un caso
// real donde el mismo campo SÍ se escapaba para el aria-label del checkbox
// pero NO para el nombre visible dos líneas más abajo.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8145;
const XSS_NAME = '<img src=x onerror="window.__xssRan=true">';

function buildMockFn(xssName){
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
      then(resolve){
        if(table === 'profiles') return resolve({ data: [{ id: 'a1', full_name: xssName, email: 'a1@test.com', role: 'athlete', coach_id: 'coach-1', plan: 'tracking', last_payment_date: null, created_at: '2026-01-01', trial_ends_at: null }], error: null });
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
    await page.evaluate((xssName) => {
      window.__xssRan = false;
      sb = window.__buildMock(xssName);
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('athletes');
    }, XSS_NAME);
    await page.waitForTimeout(300);

    const html = await page.evaluate(() => document.getElementById('athletesList').innerHTML);
    const xssRan = await page.evaluate(() => window.__xssRan === true);
    const containsRawTag = html.includes('<img src=x onerror=');

    console.log('¿Se ejecutó el payload (onerror)?', xssRan);
    console.log('¿Quedó un <img> crudo en el HTML?', containsRawTag);
    assert.strictEqual(xssRan, false, 'El nombre del alumno con HTML/JS se ejecutó en la lista del coach — XSS real');
    assert.strictEqual(containsRawTag, false, 'El HTML del nombre del alumno no quedó escapado en la lista');
    assert.ok(html.includes('&lt;img'), 'El nombre debería aparecer escapado (&lt;img...) en vez de crudo');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — athletes-list-xss: el nombre del alumno se escapa en la lista del coach, no se ejecuta como HTML/JS.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
