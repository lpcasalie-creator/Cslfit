'use strict';
// Pedido de Luis ("mejoras chicas de experiencia del alumno"): hoy, si un
// alumno se equivoca al cargar un peso o un tiempo, no hay forma de
// corregirlo — hay que borrar el registro entero y volver a cargarlo de
// cero. Se agrega "✎ editar" en Mis Máximos (RM) y en Scores, mismo patrón
// que toggleEditAthleteName/saveAthleteName en Mis Alumnos. Cubre:
//
// 1. RM: el input de edición muestra el valor ya convertido a la unidad de
//    preferencia (kg/lb), y al guardar se reconvierte a kg canónico antes
//    de mandarlo a la base — igual que el resto del formulario de 1RM.
// 2. Scores: el input de edición muestra el texto tal cual se guardó (sin
//    conversión — "result" es texto libre: tiempo, rounds+reps o carga).
// 3. "Cancelar" vuelve a mostrar la fila normal (con "editar"/"Borrar"),
//    sin haber tocado la base.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8181;

function buildMockFn(){
  function chain(table, state){
    const api = {
      select(){ return api; }, eq(){ return api; }, order(){ return api; }, limit(){ return api; },
      update(row){
        if(table === 'scores') state.scoreUpdates.push(row);
        return api;
      },
      async delete(){ return { data: null, error: null }; },
      then(resolve){
        if(table === 'scores') resolve({ data: state.scores, error: null });
        else resolve({ data: [], error: null });
      },
    };
    return api;
  }
  const state = { scores: [], scoreUpdates: [] };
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

    // --- Caso 1 + 3: editar un registro de RM (con conversión de unidad) ---
    const case1 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      currentWeightUnit = 'lb'; // justo el caso donde una conversión mal hecha se nota
      state.scores = [
        { id: 'r1', name: 'Back Squat', result: '100', category: 'custom', score_type: 'load', created_at: '2026-01-01' },
      ];
      await renderRMHistory();
      const antesHtml = document.getElementById('rmHistory').innerHTML;
      toggleEditRM('r1');
      const inputValTrasAbrir = document.getElementById('rmEditInput_r1').value;

      // Cambia el valor (typo corregido: 100kg -> el atleta quería 104kg) y guarda.
      document.getElementById('rmEditInput_r1').value = String(Math.round(104 * 2.20462 * 10) / 10); // 104 kg en lb, redondeado igual que kgToWeightInputVal
      const btn = document.querySelector('#rmItemWrap_r1 button.btn');
      await saveEditRM('r1', btn);

      return {
        teniaBotonEditar: /✎ editar/.test(antesHtml),
        inputValTrasAbrir,
        updateEnviado: state.scoreUpdates[0],
      };
    });
    assert.ok(case1.teniaBotonEditar, 'La fila de RM debería mostrar el botón "✎ editar"');
    assert.strictEqual(case1.inputValTrasAbrir, '220.5', `El input debería abrir con el valor convertido a lb (100kg ≈ 220.5lb), salió "${case1.inputValTrasAbrir}"`);
    assert.ok(case1.updateEnviado, 'Guardar debería mandar un update a la tabla scores');
    assert.ok(Math.abs(parseFloat(case1.updateEnviado.result) - 104) < 0.5, `El valor guardado debería reconvertirse a ~104kg, salió "${case1.updateEnviado.result}"`);

    // --- Caso 2: editar un score de texto libre (sin conversión) ---
    const case2 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      state.scores = [
        { id: 's1', name: 'Fran', result: '4:30', category: 'girls', score_type: 'time', created_at: '2026-01-01' },
      ];
      document.getElementById('scoreFilter') && (document.getElementById('scoreFilter').value = 'all');
      await renderScores();
      const antesHtml = document.getElementById('scoreList').innerHTML;
      toggleEditScore('s1');
      const inputValTrasAbrir = document.getElementById('scoreEditInput_s1').value;

      document.getElementById('scoreEditInput_s1').value = '4:03'; // typo corregido
      const btn = document.querySelector('#scoreItemWrap_s1 button.btn');
      await saveEditScore('s1', btn);

      return {
        teniaBotonEditar: /✎ editar/.test(antesHtml),
        inputValTrasAbrir,
        updateEnviado: state.scoreUpdates[0],
      };
    });
    assert.ok(case2.teniaBotonEditar, 'La fila de Scores debería mostrar el botón "✎ editar"');
    assert.strictEqual(case2.inputValTrasAbrir, '4:30', 'El input debería abrir con el texto tal cual se guardó, sin conversión');
    assert.ok(case2.updateEnviado, 'Guardar debería mandar un update a la tabla scores');
    assert.strictEqual(case2.updateEnviado.result, '4:03', 'El valor guardado debería ser exactamente el texto nuevo, sin reinterpretarlo');

    // --- Caso 3: "Cancelar" no toca la base ---
    const case3 = await page.evaluate(async () => {
      const { mock, state } = window.__buildMock();
      sb = mock;
      currentUser = { id: 'athlete-1' };
      state.scores = [
        { id: 's2', name: 'Fran', result: '4:30', category: 'girls', score_type: 'time', created_at: '2026-01-01' },
      ];
      await renderScores();
      toggleEditScore('s2');
      document.querySelector('#scoreItemWrap_s2 button.del').click(); // "Cancelar"
      await new Promise(r => setTimeout(r, 50)); // renderScores() que dispara Cancelar es async
      return {
        updatesEnviados: state.scoreUpdates.length,
        volvioAMostrarEditar: /✎ editar/.test(document.getElementById('scoreList').innerHTML),
      };
    });
    assert.strictEqual(case3.updatesEnviados, 0, 'Cancelar no debería mandar ningún update');
    assert.ok(case3.volvioAMostrarEditar, 'Cancelar debería volver a mostrar la fila normal con "editar"');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — edit-scores-rm: se puede corregir un resultado ya cargado en RM (con conversión de unidad) y en Scores (texto libre), y Cancelar no toca la base.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
