'use strict';
// Test de regresión de la auditoría de calidad del Generador Automático
// (re-revisión de HYROX): el bloque de "Fuerza" de cada día de HYROX
// (Carrera/Postas/Roxzone/Motor largo/Simulación) era un texto fijo — "Core:
// Plancha 3x40s · Dead Bug 3x10/lado" — EN TODOS LOS DÍAS Y TODAS LAS
// SEMANAS de cualquier programa, sin variar nunca, a diferencia de todo lo
// demás en el programa (confirmado por simulación: 7.992 repeticiones en
// 28.884 días revisados). El fix reutiliza el mismo pool que ya usa Cardio
// (CARDIO_ACCESSORY, 6 opciones) con _pickAcc (memoria semanal vía
// opts._used, el mismo mecanismo que ya usa Gimnasia para sus accesorios) en
// vez de un string suelto.
//
// Cubre: generando varias semanas de HYROX con 4-5 días/semana (varios días
// de la misma semana piden un Core), el Core varía entre semanas, y dentro
// de la misma semana nunca repite cuando el pool tiene alternativas reales
// (con sólo 6 opciones y hasta 5 días/semana puede agotarse — ahí _pickAcc
// degrada con gracia, no es un bug). La semana de test queda fuera de este
// chequeo a propósito: ahí el día no-de-carrera usa un texto fijo distinto
// ("Sin trabajo de fuerza — llegar descansado al test"), por diseño, igual
// que ya pasa en Cardio/Fuerza/Musculación.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8165;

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

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.addInitScript(buildSupabaseMockFn.toString() + '\nwindow.__buildMock = buildSupabaseMockFn;');
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
    await page.evaluate(() => {
      sb = window.__buildMock();
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach', full_name: 'Luis' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('prog');
    });

    const result = await page.evaluate(() => {
      document.getElementById('genFocus').value = 'hyrox';
      document.getElementById('genFocus').dispatchEvent(new Event('change'));
      document.getElementById('genWeeks').value = '7'; // sin semana de test (hasTestWeek requiere >=8)
      document.getElementById('genDays').value = '5';
      document.getElementById('genDays').dispatchEvent(new Event('change'));
      document.getElementById('genLevel').value = 'intermedio';
      document.getElementById('genEquipment').value = 'completo';
      document.getElementById('genDuration').value = '60';
      document.getElementById('genRestriction').value = 'ninguna';
      document.getElementById('genPriorFeedback').value = 'normal';
      autoGenerateProgram();
      const dayIndices = DAY_INDEX_MAP[5];
      const allCoreTexts = [];
      const adjacentDupes = [];
      for(let w = 1; w <= 7; w++){
        let prevCore = null;
        for(const dIdx of dayIndices){
          const f = document.getElementById(`day_w${w}_d${dIdx}_fuerza`);
          if(!f) continue;
          const txt = f.value.trim();
          allCoreTexts.push(txt);
          if(prevCore !== null && txt === prevCore) adjacentDupes.push({ w, dIdx, txt });
          prevCore = txt;
        }
      }
      return { allCoreTexts, adjacentDupes };
    });

    const uniqueCoreTexts = new Set(result.allCoreTexts);
    assert.ok(uniqueCoreTexts.size > 1,
      `El Core de HYROX debería variar entre semanas/días — salieron ${uniqueCoreTexts.size} texto(s) únicos de ${result.allCoreTexts.length} días: ${JSON.stringify([...uniqueCoreTexts])}`);
    assert.strictEqual(result.adjacentDupes.length, 0,
      `El Core de HYROX repitió entre días consecutivos de la misma semana:\n${JSON.stringify(result.adjacentDupes, null, 2)}`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log(`OK — hyrox-core-variety: el Core de HYROX varía (${uniqueCoreTexts.size} textos distintos en ${result.allCoreTexts.length} días) y no repite entre días consecutivos de la misma semana.`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
