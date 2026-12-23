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
// 2. El catálogo real de movimientos de TRX/anillas (pedido de seguimiento:
//    "agrega todos los movimientos que se pueden hacer con TRX y/o anillas").
//    Antes de esto, sentadilla y press horizontal con equipo reducido a
//    banda+TRX caían siempre al fallback de seguridad de _filtrarPoolPorEquipo
//    (sin NINGUNA alternativa real en el pool, nunca bloquea — devuelve el
//    pool sin filtrar) y terminaban sugiriendo igual un movimiento de
//    mancuerna. Ahora esos pools tienen una alternativa real de TRX. Se
//    prueba el mecanismo directo, pool por pool: uno que YA tenía alternativa
//    antes (confirma que sigue filtrando), dos que NO tenían y ahora sí
//    (confirma que el catálogo nuevo se usa de verdad), y uno que sigue sin
//    tener ninguna a propósito —push_vertical/press overhead no tiene
//    reemplazo real con TRX/anillas— (confirma que el fallback seguro
//    sigue funcionando donde corresponde, sin pool vacío ni excepción).
//
// 3. Las equivalencias TRX↔anillas (CROSSFIT_EQUIPO_EQUIVALENTE, en los dos
//    sentidos): con solo 'trx' marcado (sin 'anillas'), Ring Row y Ring
//    Push-up deben estar disponibles pero Ring Dip NO (necesita el aro
//    rígido de una anilla de verdad); con solo 'anillas' marcado (sin
//    'trx'), los movimientos asistidos nombrados "TRX ..." (sentadilla/
//    estocada asistida colgando) también deben estar disponibles — son la
//    misma mecánica, colgado de una correa.
//
// 4. Que autoGenerateProgram() con equipmentSet activo (enfoque "general",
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

      // Equivalencia TRX→anillas, sin 'anillas' marcado: Ring Row y el Ring
      // Push-up nuevo deben estar disponibles, Ring Dip NO.
      const ringRowOk = _crossfitEquipoDisponible('Ring Row', opts);
      const ringPushUpOk = _crossfitEquipoDisponible('Ring Push-up', opts);
      const ringDipOk = _crossfitEquipoDisponible('Ring Dip', opts);
      // Equivalencia anillas→TRX, en el otro sentido: con solo 'anillas'
      // marcado (sin 'trx'), un asistido nombrado "TRX ..." también sirve.
      const soloAnillas = { equipmentSet: new Set(['anillas']) };
      const trxSquatConSoloAnillasOk = _crossfitEquipoDisponible('TRX Pistol Squat asistido', soloAnillas);

      // Pool que YA tenía alternativa real antes de este catálogo nuevo:
      // debe seguir reduciéndose igual que siempre.
      const pullSecFiltrado = _filtrarPoolPorEquipo(MUSC_POOLS.pull.secondary.limitado, opts);
      // Dos pools que ANTES caían siempre al fallback (sin ninguna
      // alternativa de banda/TRX) y ahora sí tienen una real del catálogo
      // nuevo — deben reducirse, no devolver el pool completo.
      const squatFiltrado = _filtrarPoolPorEquipo(GEN_POOLS.fuerza.squat.limitado, opts);
      const pushHorizFiltrado = _filtrarPoolPorEquipo(GEN_POOLS.fuerza.push_horizontal.limitado, opts);
      // Pool que sigue sin tener NINGUNA alternativa a propósito (press
      // overhead no tiene reemplazo real con TRX/anillas): fallback seguro,
      // nunca un pool vacío ni una excepción — se usa el pool completo.
      const pushVerticalFiltrado = _filtrarPoolPorEquipo(GEN_POOLS.fuerza.push_vertical.limitado, opts);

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
        ringRowOk, ringPushUpOk, ringDipOk, trxSquatConSoloAnillasOk, threw, threwMsg,
        pullSecTotal: MUSC_POOLS.pull.secondary.limitado.length,
        pullSecFiltradoLen: pullSecFiltrado.length,
        pullSecTieneSoloCompatibles: pullSecFiltrado.every(name => _crossfitEquipoDisponible(name, opts)),
        squatTotal: GEN_POOLS.fuerza.squat.limitado.length,
        squatFiltrado,
        pushHorizTotal: GEN_POOLS.fuerza.push_horizontal.limitado.length,
        pushHorizFiltrado,
        pushVerticalTotal: GEN_POOLS.fuerza.push_vertical.limitado.length,
        pushVerticalFiltradoLen: pushVerticalFiltrado.length,
        sessionCount: Object.keys(_generatedSessions).length,
      };
    });

    assert.strictEqual(result.ringRowOk, true, 'Con solo TRX marcado, Ring Row debería estar disponible (equivalencia TRX≈Ring Row)');
    assert.strictEqual(result.ringPushUpOk, true, 'Con solo TRX marcado, Ring Push-up debería estar disponible (equivalencia TRX≈Ring Push-up)');
    assert.strictEqual(result.ringDipOk, false, 'Con solo TRX marcado (sin anillas), Ring Dip NO debería estar disponible — necesita anillas de verdad');
    assert.strictEqual(result.trxSquatConSoloAnillasOk, true, 'Con solo anillas marcado (sin TRX), "TRX Pistol Squat asistido" debería estar disponible (misma mecánica colgado de una correa)');

    assert.ok(result.pullSecFiltradoLen > 0 && result.pullSecFiltradoLen < result.pullSecTotal,
      `MUSC_POOLS.pull.secondary.limitado tiene alternativas reales de banda/TRX hoy — se esperaba que _filtrarPoolPorEquipo redujera el pool (de ${result.pullSecTotal}), salió ${result.pullSecFiltradoLen}`);
    assert.ok(result.pullSecTieneSoloCompatibles, 'Todo lo que devuelve _filtrarPoolPorEquipo debería pasar _crossfitEquipoDisponible');

    assert.ok(result.squatFiltrado.length > 0 && result.squatFiltrado.length < result.squatTotal,
      `GEN_POOLS.fuerza.squat.limitado ahora tiene "TRX Pistol Squat asistido" — se esperaba que se redujera (de ${result.squatTotal}), salió ${JSON.stringify(result.squatFiltrado)}`);
    assert.deepStrictEqual(result.squatFiltrado, ['TRX Pistol Squat asistido'], `squat.limitado filtrado con banda+TRX debería ser solo TRX Pistol Squat asistido, salió ${JSON.stringify(result.squatFiltrado)}`);

    assert.ok(result.pushHorizFiltrado.length > 0 && result.pushHorizFiltrado.length < result.pushHorizTotal,
      `GEN_POOLS.fuerza.push_horizontal.limitado ahora tiene Ring Push-up/TRX Chest Press — se esperaba que se redujera (de ${result.pushHorizTotal}), salió ${JSON.stringify(result.pushHorizFiltrado)}`);

    assert.strictEqual(result.pushVerticalFiltradoLen, result.pushVerticalTotal,
      `GEN_POOLS.fuerza.push_vertical.limitado sigue sin alternativa de banda/TRX a propósito (press overhead) — se esperaba el fallback seguro (pool completo), salió ${result.pushVerticalFiltradoLen} de ${result.pushVerticalTotal}`);

    assert.strictEqual(result.threw, false, `autoGenerateProgram() con equipmentSet activo no debería tirar error: ${result.threwMsg}`);
    assert.ok(result.sessionCount > 0, 'autoGenerateProgram() debería haber generado sesiones');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — vacation-program: el catálogo nuevo de TRX/anillas le da alternativas reales a sentadilla y press horizontal (antes caían siempre al fallback), push_vertical sigue cayendo al fallback seguro a propósito, las equivalencias TRX↔anillas funcionan en los dos sentidos sin abrir Ring Dip, y autoGenerateProgram() con equipmentSet activo no rompe nada.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
