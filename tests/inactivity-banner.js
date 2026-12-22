'use strict';
// Test de regresión del aviso de inactividad en Home del alumno (análisis de
// activación: "nadie le avisa al propio alumno si lleva varios días sin
// entrar" — esa señal ya existía para el coach en Mis Alumnos vía
// getLastActivityMap, nunca para el alumno mismo). Mismo criterio
// "recordatorio, no bloqueo" que homeTrialCard/homePaymentCard, mismo umbral
// (>7 días) que ya usa el coach. Cubre:
// 1. Sin actividad NUNCA registrada: no se muestra (eso es "recién empieza",
//    lo cubre el checklist de primeros pasos, no esto).
// 2. Actividad reciente (<=7 días): no se muestra.
// 3. Pasados 7 días: se muestra con el texto correcto.
// 4. El botón "Avisarle a mi coach" manda el mensaje por el chat existente.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8157;

function buildMockFn(profile, lastActivityDaysAgo){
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
      then(resolve){
        // getLastActivityMap consulta body_entries/skills_entries/scores/
        // wod_notes/hyrox_results — basta con que UNA de ellas devuelva la
        // fecha simulada para que el cálculo de días la tome.
        if(lastActivityDaysAgo !== null && table === 'scores'){
          const d = new Date(); d.setDate(d.getDate() - lastActivityDaysAgo);
          return resolve({ data: [{ user_id: profile.id, created_at: d.toISOString() }], error: null });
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

    const profile = { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:'coach-1', trial_ends_at:null, last_payment_date:null };

    // --- 1. Nunca registró actividad: no se muestra ---
    await page.evaluate((p) => { window.__calls=[]; sb = window.__buildMock(p, null); }, profile);
    await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
    await page.waitForTimeout(150);
    let visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeInactiveCard')).display !== 'none');
    assert.strictEqual(visible, false, 'Sin actividad nunca registrada, no debería mostrarse (es "recién empieza", no inactividad)');

    // --- 2. Actividad reciente (3 días): no se muestra ---
    await page.evaluate((p) => { sb = window.__buildMock(p, 3); }, profile);
    await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
    await page.waitForTimeout(150);
    visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeInactiveCard')).display !== 'none');
    assert.strictEqual(visible, false, 'Con actividad hace 3 días, no debería mostrarse todavía');

    // --- 3. Pasados 7 días (12 días): se muestra con el texto correcto ---
    await page.evaluate((p) => { sb = window.__buildMock(p, 12); }, profile);
    await page.evaluate(async () => { await onLoggedIn({ id: 'a1', email: 'daniel@test.com' }); });
    await page.waitForTimeout(150);
    visible = await page.evaluate(() => getComputedStyle(document.getElementById('homeInactiveCard')).display !== 'none');
    assert.strictEqual(visible, true, 'Pasados 7 días de inactividad, debería mostrarse');
    const title = await page.evaluate(() => document.getElementById('homeInactiveTitle').textContent);
    console.log('Título del aviso de inactividad:', title);
    assert.ok(title.includes('12'), `El texto debería mencionar 12 días, llegó: "${title}"`);

    // --- 4. El botón manda mensaje al coach ---
    await page.evaluate(() => { window.__calls = []; });
    await page.evaluate(() => requestInactivityFollowup(document.querySelector('button[onclick="requestInactivityFollowup(this)"]')));
    await page.waitForTimeout(200);
    const msgInsert = await page.evaluate(() => window.__calls.find(c => c[0]==='insert' && c[1]==='messages'));
    assert.ok(msgInsert, 'Debería mandar un mensaje al coach por el chat existente');
    assert.strictEqual(msgInsert[2].athlete_id, 'a1');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — inactivity-banner: nunca alarma el día 1, respeta el umbral de 7 días, y el botón avisa al coach.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
