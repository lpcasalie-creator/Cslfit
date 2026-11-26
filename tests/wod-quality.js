'use strict';
// Test de regresión de calidad de WOD — cubre 2 bugs reales reportados por
// Luis con capturas de producción el mismo día:
//
// 1. "For Time (cap 10') (Single CrossFit): 20s L-sit" — un movimiento hold
//    estático (CROSSFIT_TIME_TYPE: Handstand Hold, L-sit, L-sit en anillas,
//    Hollow Hold, Superman Hold) como ÚNICO contenido de un WOD "For Time" no
//    tiene sentido: no hay nada que completar "lo más rápido posible", es
//    solo sostener una posición un número fijo de segundos. Fix en
//    _crossfitBuildMetcon: un hold ya no puede ser el único movimiento
//    elegido cuando nSlots===1 (el único nSlots que produce el formato
//    'Single', ver CROSSFIT_FORMAT_SLOTS) — en Couplet/Triplet/Chipper/EMOM
//    (nSlots>1) un hold mezclado con otros movimientos sigue siendo válido.
//
// 2. "4 Toes-to-Bar" al lado de "41 Burpee"/"41 Devil Press" en el mismo
//    Chipper — sin relación de volumen entre sí. Causa: hasScaling(name)
//    (pensado solo para saber si el movimiento tiene una escalera de
//    sustitución para principiante) también se usaba como señal de
//    DIFICULTAD, capando el volumen a 3-6 reps PARA CUALQUIER NIVEL. Correcto
//    para un movimiento genuinamente raro/técnico incluso en avanzado
//    (Muscle-up, HSPU, Pistol, Rope Climb), pero mal para 7 movimientos de
//    ALTO VOLUMEN estándar en CrossFit real que también tienen escalera
//    (Wall Ball, Wall Balls, Double Unders, Toes-to-Bar, Chest-to-Bar Pull-up,
//    Kipping Pull-up, GHD Sit-up) — "Karen" son 150 Wall Ball, "Annie" llega a
//    50 Double Unders seguidos. Fix: CROSSFIT_ALTO_VOLUMEN_PESE_A_ADVANCED les
//    saca el techo de 3-6 (quedan en volumen tipo INTERMEDIATE, 8-12+) sin
//    tocar su exclusión de principiante, que sigue intacta.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8142;
const TIME_HOLDS = ['Handstand Hold', 'L-sit', 'L-sit en anillas', 'Hollow Hold', 'Superman Hold'];
const CORREGIDOS_ALTO_VOLUMEN = ['Wall Ball', 'Wall Balls', 'Double Unders', 'Toes-to-Bar', 'Chest-to-Bar Pull-up', 'Kipping Pull-up', 'GHD Sit-up'];
const DEBEN_SEGUIR_BAJOS = ['Ring Muscle-up', 'Bar Muscle-up', 'Strict Handstand Push-up', 'Kipping HSPU', 'Pistol (Single-Leg Squat)', 'Rope Climb', 'Legless Rope Climb', 'Press to Handstand'];

async function setup(page){
  await page.evaluate(() => {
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
    sb = { from: () => chain() };
    currentUser = { id: 'coach-1' };
    currentProfile = { role: 'coach' };
    document.getElementById('authGate').style.display = 'none';
    document.getElementById('appRoot').style.display = 'block';
    showView('prog');
  });
}

async function checkNoSingleHoldOnly(page){
  return page.evaluate((TIME_HOLDS) => {
    const rotos = [];
    let totalSingles = 0;
    for(const daysPerWeek of [3, 4, 5]){
      for(const level of ['principiante', 'intermedio', 'avanzado']){
        document.getElementById('genFocus').value = 'crossfit';
        document.getElementById('genWeeks').value = '8';
        document.getElementById('genDays').value = String(daysPerWeek);
        document.getElementById('genDays').dispatchEvent(new Event('change'));
        document.getElementById('genLevel').value = level;
        document.getElementById('genEquipment').value = 'completo';
        autoGenerateProgram();
        const dayIndices = DAY_INDEX_MAP[daysPerWeek];
        for(let w = 1; w <= 8; w++){
          for(const d of dayIndices){
            const wodEl = document.getElementById(`day_w${w}_d${d}_wod`);
            if(!wodEl || !wodEl.value) continue;
            const wod = wodEl.value;
            if(!/\(Single CrossFit\)/.test(wod)) continue;
            totalSingles++;
            if(TIME_HOLDS.some(h => wod.includes(h))) rotos.push({ daysPerWeek, level, w, d, wod });
          }
        }
      }
    }
    return { totalSingles, rotos };
  }, TIME_HOLDS);
}

async function checkVolumeClassification(page){
  return page.evaluate(({ CORREGIDOS_ALTO_VOLUMEN, DEBEN_SEGUIR_BAJOS }) => {
    const corregidos = CORREGIDOS_ALTO_VOLUMEN.map(n => ({
      name: n,
      banidoDePrincipiante: _crossfitDifficulty(n) === 'ADVANCED',
      repsAvanzado: parseInt(_crossfitPrescribe(n, 3, 0, 'avanzado', 'largo'), 10),
    }));
    const siguenBajos = DEBEN_SEGUIR_BAJOS.map(n => ({
      name: n,
      repsAvanzado: parseInt(_crossfitPrescribe(n, 3, 0, 'avanzado', 'largo'), 10),
    }));
    return { corregidos, siguenBajos };
  }, { CORREGIDOS_ALTO_VOLUMEN, DEBEN_SEGUIR_BAJOS });
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await setup(page);

    const { totalSingles, rotos } = await checkNoSingleHoldOnly(page);
    console.log(`Singles "For Time" generados: ${totalSingles} — con un hold estático como único contenido: ${rotos.length}`);
    assert.ok(totalSingles > 0, 'No se generó ningún WOD formato Single — revisar si el sweep sigue cubriendo el caso real');
    assert.strictEqual(rotos.length, 0, `Single roto con hold estático como único contenido:\n${JSON.stringify(rotos, null, 2)}`);

    const { corregidos, siguenBajos } = await checkVolumeClassification(page);
    console.log('Movimientos corregidos (deben seguir vetados para principiante, pero con volumen real en avanzado):');
    corregidos.forEach(c => console.log(`  ${c.name}: vetado=${c.banidoDePrincipiante}, reps avanzado=${c.repsAvanzado}`));
    corregidos.forEach(c => {
      assert.strictEqual(c.banidoDePrincipiante, true, `${c.name} ya no está vetado para principiante — no debería recibirlo sin escalar`);
      assert.ok(c.repsAvanzado > 6, `${c.name} sigue capado a bajo volumen para avanzado (${c.repsAvanzado} reps) — se esperaba >6`);
    });
    console.log('Movimientos que deben seguir en bajo volumen (genuinamente técnicos/raros):');
    siguenBajos.forEach(c => console.log(`  ${c.name}: reps avanzado=${c.repsAvanzado}`));
    siguenBajos.forEach(c => {
      assert.ok(c.repsAvanzado <= 6, `${c.name} dejó de estar en bajo volumen (${c.repsAvanzado} reps) — se esperaba <=6, revisar si se tocó CROSSFIT_ALTO_VOLUMEN_PESE_A_ADVANCED o _crossfitDifficulty por error`);
    });

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — wod-quality: sin Singles rotos con hold estático, volumen correcto en los 7 movimientos corregidos y sin tocar los genuinamente técnicos.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
