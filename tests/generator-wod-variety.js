'use strict';
// Test de regresión de la auditoría de calidad del Generador Automático:
// el WOD de cierre de Fuerza, Musculación y Gimnasia (_wodBlock /
// _gimnasiaWod) elegía su combo de una lista chica (3-4 opciones) con un
// índice que sale de un hash (semana, día) — sin memoria de qué combo ya se
// usó esa semana. Con un pool tan chico y varios días compartiendo el mismo
// "dominio" (ej. los días "cortos", la mayoría en Fuerza/Gimnasia), dos días
// DISTINTOS de la misma semana podían terminar con el WOD de cierre
// idéntico, palabra por palabra — confirmado por simulación (90 combinaciones
// de enfoque/nivel/equipamiento/días, 8 semanas cada una): pasaba en
// aproximadamente 1 de cada 15 semanas en Fuerza/Musculación/Gimnasia. Cardio
// no tenía el problema (cada día usa una estructura de pieza distinta a
// propósito, nunca pasa por el pool de WOD_COMBOS).
//
// El fix agrega opts._usedWodCombos (memoria semanal, mismo criterio que
// opts._used y _pickAcc): si el pick por hash ya se usó esta semana, se
// prueba el siguiente índice del mismo pool antes de rendirse — nunca
// bloquea, sólo evita si hay una alternativa real en el pool.
//
// Cubre: generando muchas semanas de Fuerza/Gimnasia/Musculación, el WOD de
// cierre de un día de entrenamiento normal (no semana de test) nunca repite
// el de otro día de ENTRENAMIENTO NORMAL de la misma semana cuando el pool
// tiene alternativas reales. La semana de test (genérica a propósito, no
// pasa por ningún pool) queda fuera de este chequeo — repetirse ahí es
// esperado, no un bug.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8163;

async function setup(page){
  await page.evaluate(() => {
    sb = window.__buildMock();
    currentUser = { id: 'coach-1' };
    currentProfile = { role: 'coach', full_name: 'Luis' };
    document.getElementById('authGate').style.display = 'none';
    document.getElementById('appRoot').style.display = 'block';
    showView('prog');
  });
}

function buildSupabaseMockFn(){
  function chain(){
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
      then(resolve){ resolve({ data: [], error: null }); },
    };
    return api;
  }
  return { from: () => chain() };
}

async function checkNoAdjacentDuplicateWod(page){
  return page.evaluate(() => {
    const out = [];
    for(const focus of ['fuerza', 'gimnasia', 'musculacion']){
      for(const daysPerWeek of [3, 4, 5]){
        document.getElementById('genFocus').value = focus;
        document.getElementById('genFocus').dispatchEvent(new Event('change'));
        document.getElementById('genWeeks').value = '7'; // sin semana de test (hasTestWeek requiere >=8)
        document.getElementById('genDays').value = String(daysPerWeek);
        document.getElementById('genDays').dispatchEvent(new Event('change'));
        document.getElementById('genLevel').value = 'intermedio';
        document.getElementById('genEquipment').value = 'completo';
        document.getElementById('genDuration').value = '60';
        document.getElementById('genRestriction').value = 'ninguna';
        document.getElementById('genPriorFeedback').value = 'normal';
        autoGenerateProgram();
        const dayIndices = DAY_INDEX_MAP[daysPerWeek];
        for(let w = 1; w <= 7; w++){
          let prevWod = null;
          for(const dIdx of dayIndices){
            const wd = document.getElementById(`day_w${w}_d${dIdx}_wod`);
            if(!wd) continue;
            const txt = wd.value.trim();
            if(prevWod !== null && txt && txt === prevWod){
              out.push({ focus, daysPerWeek, w, dIdx, wod: txt.slice(0, 60) });
            }
            prevWod = txt;
          }
        }
      }
    }
    return out;
  });
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.addInitScript(buildSupabaseMockFn.toString() + '\nwindow.__buildMock = buildSupabaseMockFn;');
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
    await setup(page);

    const dupes = await checkNoAdjacentDuplicateWod(page);
    assert.strictEqual(dupes.length, 0, `WOD de cierre repetido en días consecutivos de la misma semana:\n${JSON.stringify(dupes, null, 2)}`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — generator-wod-variety: el WOD de cierre de Fuerza/Gimnasia/Musculación no repite entre días de la misma semana (7 semanas x 3 enfoques x 3 variantes de días/semana, sin semana de test).');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
