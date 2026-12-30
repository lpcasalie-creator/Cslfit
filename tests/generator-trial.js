'use strict';
// "Solo seguimiento": el Generador Automático completo pasa a ser una
// prueba gratis de 7 días (pedido/decisión de Luis, estrategia de venta —
// ver /root/.claude/plans/vectorized-toasting-cupcake.md): antes de este
// cambio, este plan (el más barato, sin coach programando a mano) veía el
// mismo Generador completo que "Con programación", sin ningún límite, lo
// que le regalaba casi todo el valor del plan caro sin incentivo de
// upgrade. Ahora: 7 días de prueba automáticos (campo propio
// `tracking_trial_ends_at`, NUNCA se reutiliza `trial_ends_at` — esa es
// otra feature, un recordatorio general que a propósito nunca bloquea
// nada), y al vencer se cierra el Generador — queda solo-lectura ("Mi
// programa"), igual que "Con programación", más Entrenamiento de
// Vacaciones (sin cambios, sigue para cualquier plan siempre). Cubre:
//
// 1. Con el trial vencido: ve `athleteProgCard` (solo lectura) con el texto
//    de "tu prueba terminó...", NO `coachProgSection`, y un botón "Pedir
//    coaching completo" que manda un mensaje real al chat del coach (mismo
//    momento de mayor intención de compra — ver requestFullCoaching, antes
//    solo vivía escondido en Ajustes).
// 2. Con el trial activo: ve el Generador completo igual que siempre, y
//    `progGeneratorDesc` menciona cuántos días quedan.
// 3. Sin el campo seteado (columna de Supabase recién migrada, o
//    cualquier caso viejo): se trata como trial activo — nunca bloquea por
//    accidente a nadie por una migración pendiente.
// 4. `extendTrackingTrial()` (botón manual de Luis en Mis Alumnos): suma 7
//    días desde la fecha de vencimiento actual si todavía no venció, o
//    desde hoy si ya venció — nunca "desperdicia" los días que quedaban.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8173;

function buildMockFn(){
  function chain(table, state){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){ return { data: null, error: null }; },
      async insert(row){
        if(table === 'messages') state.messages.push(row);
        return { data: [{ id: 'mock-id', ...row }], error: null };
      },
      update(row){
        if(table === 'profiles') state.profileUpdates.push(row);
        return api;
      },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'profiles') resolve({ data: state.athletes, error: null });
        else resolve({ data: [], error: null });
      },
    };
    return api;
  }
  const state = { profileUpdates: [], athletes: [], messages: [] };
  return { mock: { from: (t) => chain(t, state) }, state };
}

function addDays(dateStr, n){
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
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

    const todayStr = await page.evaluate(() => _todayDateStr());
    const vencido = addDays(todayStr, -1);
    const activo = addDays(todayStr, 3);

    // Caso 1: trial vencido.
    const case1 = await page.evaluate((vencido) => {
      const built = window.__buildMock();
      sb = built.mock;
      window.__builtForCase1 = built;
      currentUser = { id: 'athlete-1' };
      currentProfile = { role: 'athlete', plan: 'tracking', full_name: 'Ricardo', tracking_trial_ends_at: vencido };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('prog');
      return {
        athleteProgCard: document.getElementById('athleteProgCard').style.display,
        coachProgSection: document.getElementById('coachProgSection').style.display,
        vacationProgCard: document.getElementById('vacationProgCard').style.display,
        desc: document.getElementById('athleteProgCardDesc').textContent,
        upgradeVisible: document.getElementById('athleteProgCardUpgrade').style.display,
      };
    }, vencido);
    assert.strictEqual(case1.athleteProgCard, 'block', 'Con trial vencido debería ver "Mi programa" (solo lectura)');
    assert.strictEqual(case1.coachProgSection, 'none', 'Con trial vencido NO debería ver el Generador completo');
    assert.strictEqual(case1.vacationProgCard, 'block', 'Entrenamiento de Vacaciones debería seguir disponible con el trial vencido');
    assert.ok(/prueba.*termin/i.test(case1.desc), `El texto debería explicar que la prueba del Generador terminó, salió: "${case1.desc}"`);
    assert.strictEqual(case1.upgradeVisible, 'block', 'Con trial vencido debería verse el botón "Pedir coaching completo" (momento de mayor intención)');
    // Fix (reporte real de Luis: "la recomendación está en argentino"): este
    // texto tenía voseo ("seguí usando") que la auditoría original no
    // detectó — ahora usa tuteo ("sigue usando").
    assert.ok(case1.desc.includes('sigue usando'), `El texto debería usar tuteo ("sigue usando"), no voseo, salió: "${case1.desc}"`);
    assert.ok(!/\bseguí\b/.test(case1.desc), `No debería quedar voseo en el texto, salió: "${case1.desc}"`);

    // El botón de arriba tiene que mandar realmente el mensaje al coach.
    const case1b = await page.evaluate(() => {
      document.querySelector('#athleteProgCardUpgrade button').click();
      return new Promise(resolve => setTimeout(() => resolve({
        messages: window.__builtForCase1.state.messages,
        msgText: document.getElementById('athleteProgCardUpgradeMsg').textContent,
      }), 50));
    });
    assert.strictEqual(case1b.messages.length, 1, 'El botón debería mandar un mensaje al chat del coach');
    assert.ok(/coaching completo/i.test(case1b.messages[0].body), `El mensaje debería pedir coaching completo, salió: "${case1b.messages[0].body}"`);
    assert.ok(/mensaje enviado/i.test(case1b.msgText), `Debería confirmar el envío, salió: "${case1b.msgText}"`);

    // El mismo mensaje de trial vencido aparece en otras 2 cards (Home y WOD,
    // mismo criterio que athleteProgCardDesc arriba) — ambas tenían el mismo
    // bug de voseo ("usá Entrenamiento de Vacaciones" → "usa").
    const case1c = await page.evaluate(() => {
      showView('home');
      const homeDesc = document.getElementById('homeSessionCompact').textContent;
      showView('wod');
      const wodDesc = document.getElementById('activeProgramContent').textContent;
      return { homeDesc, wodDesc };
    });
    [case1c.homeDesc, case1c.wodDesc].forEach((texto, i) => {
      const nombre = i === 0 ? 'Home' : 'WOD';
      assert.ok(texto.includes('usa Entrenamiento de Vacaciones'), `${nombre}: debería usar tuteo ("usa Entrenamiento de Vacaciones"), salió: "${texto}"`);
      assert.ok(!/\busá\b/.test(texto), `${nombre}: no debería quedar voseo, salió: "${texto}"`);
    });

    // Caso 2: trial activo — ve el Generador completo, con los días que quedan.
    const case2 = await page.evaluate((activo) => {
      currentProfile = { role: 'athlete', plan: 'tracking', full_name: 'Ricardo', tracking_trial_ends_at: activo };
      showView('prog');
      return {
        athleteProgCard: document.getElementById('athleteProgCard').style.display,
        coachProgSection: document.getElementById('coachProgSection').style.display,
        desc: document.getElementById('progGeneratorDesc').textContent,
        upgradeVisible: document.getElementById('athleteProgCardUpgrade').style.display,
      };
    }, activo);
    assert.strictEqual(case2.athleteProgCard, 'none', 'Con trial activo debería ver el Generador, no "Mi programa"');
    assert.strictEqual(case2.coachProgSection, 'block', 'Con trial activo debería ver el Generador completo');
    assert.ok(/3 día/.test(case2.desc), `El texto debería mencionar los 3 días que quedan, salió: "${case2.desc}"`);
    assert.strictEqual(case2.upgradeVisible, 'none', 'Con trial activo NO debería verse el botón de upgrade (todavía tiene el Generador)');

    // Caso 3: campo nunca seteado (ej. columna recién migrada) — nunca
    // bloquea por accidente, se trata como trial activo.
    const case3 = await page.evaluate(() => {
      currentProfile = { role: 'athlete', plan: 'tracking', full_name: 'Ricardo' };
      showView('prog');
      return {
        athleteProgCard: document.getElementById('athleteProgCard').style.display,
        coachProgSection: document.getElementById('coachProgSection').style.display,
      };
    });
    assert.strictEqual(case3.coachProgSection, 'block', 'Sin tracking_trial_ends_at seteado, nunca debería bloquear por accidente');
    assert.strictEqual(case3.athleteProgCard, 'none', 'Sin tracking_trial_ends_at seteado, nunca debería bloquear por accidente');

    // Caso 4: extendTrackingTrial() — suma 7 días desde la fecha de
    // vencimiento actual si todavía no venció (no debería tirar los días
    // que le quedaban).
    const case4 = await page.evaluate((activo) => {
      const built = window.__buildMock();
      sb = built.mock;
      currentUser = { id: 'coach-1' };
      built.state.athletes = [{ id: 'athlete-1', role: 'athlete', plan: 'tracking', tracking_trial_ends_at: activo }];
      _coachAthletesCache = built.state.athletes;
      return extendTrackingTrial('athlete-1').then(() => ({
        updates: built.state.profileUpdates,
      }));
    }, activo);
    assert.strictEqual(case4.updates.length, 1, 'extendTrackingTrial debería escribir exactamente un update');
    assert.strictEqual(case4.updates[0].tracking_trial_ends_at, addDays(activo, 7), `Debería sumar 7 días desde el vencimiento actual (${activo}), salió ${case4.updates[0].tracking_trial_ends_at}`);

    // Caso 4b: si ya venció, suma 7 días desde HOY (no desde la fecha vieja).
    const case4b = await page.evaluate(({ vencido }) => {
      const built = window.__buildMock();
      sb = built.mock;
      currentUser = { id: 'coach-1' };
      built.state.athletes = [{ id: 'athlete-1', role: 'athlete', plan: 'tracking', tracking_trial_ends_at: vencido }];
      _coachAthletesCache = built.state.athletes;
      return extendTrackingTrial('athlete-1').then(() => ({
        updates: built.state.profileUpdates,
      }));
    }, { vencido, todayStr });
    assert.strictEqual(case4b.updates[0].tracking_trial_ends_at, addDays(todayStr, 7), `Con el trial ya vencido, debería sumar 7 días desde hoy (${todayStr}), salió ${case4b.updates[0].tracking_trial_ends_at}`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — generator-trial: "Solo seguimiento" pierde el Generador completo (queda solo "Mi programa" + Vacaciones) cuando su prueba de 7 días vence, lo mantiene mientras está activa o el campo no está seteado, y extendTrackingTrial() suma 7 días desde el vencimiento vigente o desde hoy si ya venció.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
