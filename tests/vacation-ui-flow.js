'use strict';
// "Entrenamiento de Vacaciones" — flujo de punta a punta para un alumno
// "Con programación" (pedido de Luis: ver /root/.claude/plans/vectorized-
// toasting-cupcake.md). Antes de este cambio, un alumno "Con programación"
// solo veía su programa asignado de solo lectura (athleteProgCard) — nunca
// el generador. Cubre:
//
// 1. La card "Entrenamiento de Vacaciones" es visible para un alumno "Con
//    programación" (a diferencia de athleteProgCard/athleteProgQuickLinks,
//    que NO usan isTrackingOnly acá — es la diferencia real de este cambio),
//    y su programa real asignado (athleteProgCard) se sigue mostrando sin
//    cambios.
// 2. Al generar, se crea un `programs` nuevo y se auto-asigna en
//    `assignments` al MISMO alumno (reutilizando _selfAssignProgram, ya
//    probado por el uso real de "solo seguimiento" desde antes de este
//    cambio) — reemplazando lo que tenía asignado.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8170;

function buildTrackingMockFn(){
  function chain(table, state){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      insert(row){ api._pending = row; api._op = 'insert'; return api; },
      update(fields){ api._pending = fields; api._op = 'update'; return api; },
      async single(){
        const saved = { id: table + '-new', ...api._pending };
        if(table === 'programs') state.programs.push(saved);
        return { data: saved, error: null };
      },
      async maybeSingle(){
        if(table === 'assignments') return { data: state.assignment, error: null };
        return { data: null, error: null };
      },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        // Awaited directo, sin .select()/.single() encadenado — el camino
        // real de _selfAssignProgram para insert/update de assignments.
        if(table === 'assignments' && api._pending){
          state.assignment = { id: state.assignment ? state.assignment.id : 'asg-new', ...api._pending };
        } else if(table === 'programs' && api._pending){
          const saved = { id: 'program-new', ...api._pending };
          state.programs.push(saved);
        }
        resolve({ data: null, error: null });
      },
    };
    return api;
  }
  const state = { programs: [], assignment: { id: 'asg-existing', program_id: 'program-real-de-luis', start_date: '2026-01-01' } };
  return { mock: { from: (t) => chain(t, state) }, state };
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.addInitScript(buildTrackingMockFn.toString() + '\nwindow.__buildTrackingMock = buildTrackingMockFn;');
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    const { mock, state } = await page.evaluate(() => window.__buildTrackingMock());
    void mock; void state; // solo para que el linter no se queje — el estado real se lee abajo vía page.evaluate

    const result = await page.evaluate(() => {
      const built = window.__buildTrackingMock();
      sb = built.mock;
      currentUser = { id: 'athlete-ricardo' };
      // "Con programación" — ANTES de este cambio no veía el generador en absoluto.
      currentProfile = { role: 'athlete', plan: 'coached', full_name: 'Ricardo' };
      // weeks:4 + start_date viejo alcanza para que computeTodayProgramEntry()
      // (llamado por showView('prog') vía renderActiveProgPreview) corte en
      // 'finished' sin necesitar program.data — no es lo que este test mide.
      cachedAssignment = { assignment_id: built.state.assignment.id, program_id: built.state.assignment.program_id, start_date: built.state.assignment.start_date, program: { name: 'Programa real de Luis', weeks: 4 } };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('prog');

      const vacVisible = document.getElementById('vacationProgCard').style.display === 'block';
      const athleteCardVisible = document.getElementById('athleteProgCard').style.display === 'block';
      const equipmentCheckboxCount = document.querySelectorAll('#vacEquipmentPicker input[type=checkbox]').length;

      document.getElementById('vacDays').value = '14';
      document.getElementById('vacDuration').value = '45';
      document.getElementById('vacLevel').value = 'intermedio';
      _vacationCustomEquipment = new Set(['cable_banda', 'trx']);

      return { vacVisible, athleteCardVisible, equipmentCheckboxCount, programIdAntes: built.state.assignment.program_id };
    });

    assert.strictEqual(result.vacVisible, true, 'Un alumno "Con programación" debería ver la card de Vacaciones');
    assert.strictEqual(result.athleteCardVisible, true, 'Un alumno "Con programación" debería seguir viendo su programa real asignado, sin cambios');
    assert.strictEqual(result.equipmentCheckboxCount, 4, `Se esperaban 4 checkboxes de implementos de viaje, salieron ${result.equipmentCheckboxCount}`);
    assert.notStrictEqual(result.programIdAntes, null, 'El alumno debería arrancar con un programa real ya asignado (para confirmar después que cambió)');

    const btn = await page.$('#vacationProgCard button');
    await btn.click();
    await page.waitForTimeout(300);

    const after = await page.evaluate(() => ({
      assignmentProgramId: cachedAssignment ? cachedAssignment.program_id : null,
      vacResultText: document.getElementById('vacResult').textContent,
    }));

    assert.notStrictEqual(after.assignmentProgramId, result.programIdAntes,
      'Después de generar el entrenamiento de vacaciones, la asignación debería apuntar a un programa NUEVO (reemplazando el real) — _selfAssignProgram no corrió');
    assert.ok(/activo/i.test(after.vacResultText), `Debería mostrar confirmación de que quedó activo, salió: "${after.vacResultText}"`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — vacation-ui-flow: un alumno "Con programación" ve la card de Vacaciones (y sigue viendo su programa real), y al generar se crea un programa nuevo que reemplaza su asignación vía el mismo _selfAssignProgram ya usado por "Solo seguimiento".');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
