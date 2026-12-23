'use strict';
// "Entrenamiento de Vacaciones" (pedido de Luis: cualquier alumno, sin
// importar su plan, puede armarse un ciclo corto con lo que tenga a mano de
// viaje — ver /root/.claude/plans/vectorized-toasting-cupcake.md). Cubre:
//
// 1. El fix real con riesgo de regresión silenciosa: el filtro duro de
//    equipamiento personalizado (_crossfitEquipoDisponible) solo se
//    aplicaba dentro del motor propio de CrossFit — Fuerza/Musculación/
//    Gimnasia/Cardio nunca llegaban a filtrar por equipmentSet, solo
//    indexaban el bucket completo/limitado (comentario "Fase 23" en el
//    código). Se cerró wireando el filtro en _pickDedup (_filtrarPoolPorEquipo),
//    el único punto de entrada compartido por esos 4 enfoques.
//
//    OJO con lo que SÍ y lo que NO garantiza este fix — confirmado
//    inspeccionando los pools reales con equipo reducido a banda elástica +
//    TRX: algunos buckets "limitado" (ej. GEN_POOLS.fuerza.squat.limitado,
//    MUSC_POOLS.push.primary.limitado) son 100% mancuerna, sin NINGUNA
//    alternativa de banda/TRX en el catálogo hoy — ahí _filtrarPoolPorEquipo
//    cae a su fallback de seguridad (nunca bloquear la generación) y devuelve
//    el pool SIN filtrar. Eso es ausencia de contenido, no un bug de wiring,
//    y corrernos un barrido completo de "cero violaciones" contra TODO el
//    programa generado mezclaría esos casos esperados con bugs reales,
//    dando una señal sucia para este test. Por eso se prueba el mecanismo
//    directo, pool por pool: uno con alternativa real (confirma que
//    SÍ filtra y reduce el pool) y uno sin ninguna (confirma el fallback
//    seguro, no una excepción ni un pool vacío).
//
// 2. La equivalencia nueva TRX≈Ring Row (CROSSFIT_EQUIPO_EQUIVALENTE): con
//    solo 'trx' marcado (sin 'anillas'), un Ring Row debe seguir
//    disponible, pero un Ring Dip NO (ese sí necesita anillas de verdad).
//
// 3. Que autoGenerateProgram() con equipmentSet activo (enfoque "general",
//    como usará el formulario de vacaciones) no rompe nada y genera
//    sesiones normalmente — regresión básica del wiring, no de precisión
//    de catálogo.
//
// No prueba el flujo completo de guardar/auto-asignar (saveProgram/
// _selfAssignProgram) porque esos ya tenían su propio camino probado por el
// uso real de "solo seguimiento" desde antes de este cambio — lo nuevo acá
// es puramente el filtro de equipamiento.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8168;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    const result = await page.evaluate(() => {
      const opts = { equipmentSet: new Set(['cable_banda', 'trx']) };

      // Equivalencia TRX≈Ring Row, sin 'anillas' marcado.
      const ringRowOk = _crossfitEquipoDisponible('Ring Row', opts);
      const ringDipOk = _crossfitEquipoDisponible('Ring Dip', opts);

      // Pool CON alternativa real de banda/TRX en el catálogo hoy: debe
      // reducirse (filtrar de verdad), no devolver el pool completo.
      const pullSecFiltrado = _filtrarPoolPorEquipo(MUSC_POOLS.pull.secondary.limitado, opts);
      // Pool SIN ninguna alternativa (100% mancuerna hoy): fallback seguro,
      // nunca un pool vacío ni una excepción — se usa el pool completo.
      const squatFiltrado = _filtrarPoolPorEquipo(GEN_POOLS.fuerza.squat.limitado, opts);

      // Regresión básica del wiring: autoGenerateProgram() con equipmentSet
      // activo (enfoque "general", como usará el formulario de vacaciones)
      // no rompe nada y genera sesiones normalmente.
      document.getElementById('genFocus').value = 'general';
      document.getElementById('genWeeks').value = '2';
      document.getElementById('genDays').value = '4';
      document.getElementById('genDays').dispatchEvent(new Event('change'));
      document.getElementById('genEquipment').value = 'personalizado';
      document.getElementById('genLevel').value = 'intermedio';
      document.getElementById('genDuration').value = '60';
      document.getElementById('genRestriction').value = 'ninguna';
      document.getElementById('genPriorFeedback').value = 'primera_vez';
      _crossfitCustomEquipment = new Set(['cable_banda', 'trx']);
      let threw = false, threwMsg = '';
      try { autoGenerateProgram(); } catch(e) { threw = true; threwMsg = e.message; }

      return {
        ringRowOk, ringDipOk, threw, threwMsg,
        pullSecTotal: MUSC_POOLS.pull.secondary.limitado.length,
        pullSecFiltradoLen: pullSecFiltrado.length,
        pullSecTieneSoloCompatibles: pullSecFiltrado.every(name => _crossfitEquipoDisponible(name, opts)),
        squatTotal: GEN_POOLS.fuerza.squat.limitado.length,
        squatFiltradoLen: squatFiltrado.length,
        sessionCount: Object.keys(_generatedSessions).length,
      };
    });

    assert.strictEqual(result.ringRowOk, true, 'Con solo TRX marcado, Ring Row debería estar disponible (equivalencia TRX≈Ring Row)');
    assert.strictEqual(result.ringDipOk, false, 'Con solo TRX marcado (sin anillas), Ring Dip NO debería estar disponible — necesita anillas de verdad');

    assert.ok(result.pullSecFiltradoLen > 0 && result.pullSecFiltradoLen < result.pullSecTotal,
      `MUSC_POOLS.pull.secondary.limitado tiene alternativas reales de banda/TRX hoy — se esperaba que _filtrarPoolPorEquipo redujera el pool (de ${result.pullSecTotal}), salió ${result.pullSecFiltradoLen}`);
    assert.ok(result.pullSecTieneSoloCompatibles, 'Todo lo que devuelve _filtrarPoolPorEquipo debería pasar _crossfitEquipoDisponible');

    assert.strictEqual(result.squatFiltradoLen, result.squatTotal,
      `GEN_POOLS.fuerza.squat.limitado es 100% mancuerna hoy (sin alternativa de banda/TRX) — se esperaba el fallback seguro (pool completo sin filtrar), salió ${result.squatFiltradoLen} de ${result.squatTotal}`);

    assert.strictEqual(result.threw, false, `autoGenerateProgram() con equipmentSet activo no debería tirar error: ${result.threwMsg}`);
    assert.ok(result.sessionCount > 0, 'autoGenerateProgram() debería haber generado sesiones');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — vacation-program: el filtro de equipamiento personalizado reduce el pool cuando hay alternativas reales, cae a un fallback seguro cuando no las hay, la equivalencia TRX≈Ring Row funciona sin abrir Ring Dip, y autoGenerateProgram() con equipmentSet activo no rompe nada.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
