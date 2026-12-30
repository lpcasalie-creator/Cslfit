'use strict';
// Test de regresión de la auditoría de calidad del Generador Automático
// (re-revisión de CrossFit/HYROX): dos lugares donde el motor insertaba un
// WOD/línea de preparación de nombre FIJO sin pasar nunca por la restricción
// de lesión del atleta, aunque Fuerza/Skills del mismo día sí se sustituían
// correctamente:
//
// 1. _crossfitPickClasico (Single/Triplet/"WOD de la casa", 1 de cada 4 días)
//    y _crossfit17cElegirBenchmark (1 benchmark real por bloque de 4 semanas)
//    sólo filtraban por nivel/equipamiento. Un benchmark de nombre fijo
//    (Isabel=Snatch, DT=Deadlift+Hang Power Clean+Push Jerk, "El Fondo"=KB
//    Swing (Russian) cargado 24/16kg, etc.) podía caerle a un atleta con
//    restricción de hombro/espalda/rodilla exactamente el movimiento que esa
//    restricción existe para evitar. Confirmado por simulación de 578
//    combinaciones nivel/equipamiento/días/semanas/restricción: 930
//    apariciones de un movimiento baneado en el texto del día.
// 2. CROSSFIT_SKILL_PROGRESION (líneas "• <preparación>" antes del
//    movimiento final de Skills) tampoco pasaba por restricción — un
//    movimiento final SEGURO (ej. "Russian Dip", válido con restricción de
//    hombro) traía como "paso previo" fijo de la tabla exactamente el
//    movimiento baneado (CROSSFIT_SKILL_PROGRESION['Russian Dip'] =
//    ['Ring Dip 2x5'] — "Ring Dip" está en RESTRICTION_EXCLUDE.hombro).
//
// El fix agrega _clasicoOk/_textRestrictOk (mismo criterio que ya usa
// _wodComboOk con WOD_RESTRICTION_BAN, pero contra la lista maestra
// RESTRICTION_EXCLUDE) y los aplica en los 3 puntos de inserción.
//
// Nota sobre falsos positivos de una verificación ingenua: un nombre SEGURO y
// deliberadamente curado (ej. "DB Push Press (impulso con piernas)", "Snatch
// Pull", "Single-Arm DB Strict Press") puede contener el nombre corto baneado
// como subcadena sin ser el mismo movimiento — por eso este test no busca el
// nombre baneado como subcadena de cualquier texto generado (eso tiene
// demasiados falsos positivos, confirmado durante la auditoría), sino que
// llama DIRECTO a las 3 funciones involucradas y verifica que nunca devuelven
// algo que choque con _clasicoOk/_textRestrictOk — la garantía real que el
// fix ofrece.
//
// Fix (auditoría propia, al agregar la zona de muñeca — pedido: "el generador
// tiene el mismo hueco que Hoy te duele algo, solo 4 zonas"): se agrega
// 'muñeca' a la lista de restricciones de este sweep. De paso se encontró
// (y se corrigió en RESTRICTION_EXCLUDE) un bug preexistente real, no
// introducido hoy: BENCHMARK_WODS.Grace describe el movimiento como "Clean &
// Jerk" (con &), nunca "Clean and Jerk" — la forma que SÍ tenía la lista de
// hombro/muñeca — así que Grace se colaba igual para un atleta con esas
// restricciones. Este sweep ahora cubre las 4 zonas.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8164;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    const result = await page.evaluate(() => {
      const out = { clasicoViol: [], benchmarkViol: [], skillProgViol: [] };
      const restrictions = ['rodilla', 'espalda', 'hombro', 'muñeca'];
      const opts = { level: 'avanzado', equipment: 'completo' };

      // 1a. _crossfitPickClasico — barrido amplio de (wi,ti) para los 3 pools
      for(const restriction of restrictions){
        const optsR = { ...opts, restriction, _recentClasicos: [] };
        for(const pool of [CROSSFIT_SINGLE_CLASICOS, CROSSFIT_TRIPLET_CLASICOS, CSL_CHIPPER_ORIGINALES]){
          for(let wi=0; wi<40; wi++){
            for(let ti=0; ti<5; ti++){
              const elegido = _crossfitPickClasico(pool, wi, ti, optsR, 0);
              if(elegido && !_textRestrictOk(elegido.desc || '', restriction)){
                out.clasicoViol.push({ restriction, wi, ti, name: elegido.name, desc: elegido.desc });
              }
            }
          }
        }
      }

      // 1b. _crossfit17cElegirBenchmark — barrido de bloques
      for(const restriction of restrictions){
        for(let blockIndex=0; blockIndex<20; blockIndex++){
          const bm = _crossfit17cElegirBenchmark(blockIndex, 'avanzado', 0, restriction);
          if(bm && !_textRestrictOk(bm.desc || '', restriction)){
            out.benchmarkViol.push({ restriction, blockIndex, name: bm.name, desc: bm.desc });
          }
        }
      }

      // 2. _crossfit17a2PrescribirSkill — todos los movimientos SEGUROS para
      // la restricción (el movimiento final ya pasó por _restrict() antes de
      // llegar acá en el flujo real — probar con uno baneado como "final"
      // sería un escenario que la app nunca produce) que tienen tabla de
      // progresión, con cada restricción, barriendo wi.
      for(const restriction of restrictions){
        for(const mov of Object.keys(CROSSFIT_SKILL_PROGRESION)){
          if(!_textRestrictOk(mov, restriction)) continue; // el final ya sería inseguro — no es un escenario real
          for(let wi=0; wi<8; wi++){
            const linea = _crossfit17a2PrescribirSkill(mov, { level:'principiante', restriction }, wi);
            if(!_textRestrictOk(linea, restriction)){
              out.skillProgViol.push({ restriction, mov, wi, linea });
            }
          }
        }
      }

      // Regresión directa del bug "Clean & Jerk" vs "Clean and Jerk": Grace
      // (30 Clean & Jerk) nunca debería pasar _clasicoOk para hombro ni muñeca.
      const grace = CROSSFIT_SINGLE_CLASICOS.find(c => c.name === 'Grace');
      out.graceBloqueadaHombro = !_clasicoOk(grace, 'hombro');
      out.graceBloqueadaMuneca = !_clasicoOk(grace, 'muñeca');

      return out;
    });

    assert.ok(result.graceBloqueadaHombro, 'Grace (30 Clean & Jerk) debería estar bloqueada para restricción de hombro');
    assert.ok(result.graceBloqueadaMuneca, 'Grace (30 Clean & Jerk) debería estar bloqueada para restricción de muñeca');

    assert.strictEqual(result.clasicoViol.length, 0,
      `_crossfitPickClasico devolvió un clásico que viola la restricción:\n${JSON.stringify(result.clasicoViol.slice(0,5), null, 2)}`);
    assert.strictEqual(result.benchmarkViol.length, 0,
      `_crossfit17cElegirBenchmark devolvió un benchmark que viola la restricción:\n${JSON.stringify(result.benchmarkViol.slice(0,5), null, 2)}`);
    assert.strictEqual(result.skillProgViol.length, 0,
      `_crossfit17a2PrescribirSkill devolvió una línea de preparación que viola la restricción:\n${JSON.stringify(result.skillProgViol.slice(0,5), null, 2)}`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — crossfit-restriction-benchmarks: los clásicos/benchmarks insertados (Single/Triplet/WOD de la casa/Fase 17C) y las líneas de preparación de Skills nunca violan la restricción de lesión del atleta.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
