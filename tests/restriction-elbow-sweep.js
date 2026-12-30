'use strict';
// Test de regresión — segunda zona nueva del generador además de
// rodilla/hombro/espalda/muñeca (pedido de Luis: "sigue con todo", después
// de agregar muñeca). Misma metodología de validación por simulación que ya
// usan las 4 zonas anteriores: generar MUCHAS semanas reales con
// #genRestriction='codo' en los 5 enfoques del generador (Fuerza, Gimnasia,
// Musculación, CrossFit, General) y confirmar que ningún texto generado
// (Fuerza/Skills/WOD, warm-up y cooldown incluidos) contiene alguno de los
// movimientos que RESTRICTION_EXCLUDE.codo existe para evitar.
//
// Esto es un chequeo de CAJA NEGRA por subcadena contra texto real generado
// (no contra nombres de pool limpios) — mismo motivo por el que
// crossfit-restriction-benchmarks.js evita este chequeo para texto libre:
// un sustituto SEGURO y real del catálogo puede contener, como subcadena
// literal, un nombre baneado de otro movimiento distinto (ej. "Scap Push-up"
// contiene "Push-up", pero un Scap Push-up mantiene el codo casi recto —
// no es el mismo riesgo). SAFE_COLLISIONS son esas frases reales del
// catálogo — se sacan del texto ANTES de buscar los nombres baneados.
const SAFE_COLLISIONS = ['Scap Push-up', 'Ring Dip asistido a una mano', 'KB Snatch técnica baja intensidad'];

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8217;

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

async function runSweep(page, safeCollisions){
  return page.evaluate((safeCollisions) => {
    const violations = [];
    const ban = RESTRICTION_EXCLUDE['codo'];
    const focuses = ['fuerza', 'gimnasia', 'musculacion', 'crossfit', 'general'];
    const levels = ['principiante', 'avanzado'];
    const equipos = ['completo', 'limitado'];
    for(const focus of focuses){
      for(const level of levels){
        for(const equipment of equipos){
          document.getElementById('genFocus').value = focus;
          document.getElementById('genFocus').dispatchEvent(new Event('change'));
          document.getElementById('genWeeks').value = '9'; // >=8 agrega semana de test real
          document.getElementById('genDays').value = '5';
          document.getElementById('genDays').dispatchEvent(new Event('change'));
          document.getElementById('genLevel').value = level;
          document.getElementById('genEquipment').value = equipment;
          document.getElementById('genDuration').value = '90'; // más bloques por día = más superficie
          document.getElementById('genRestriction').value = 'codo';
          document.getElementById('genPriorFeedback').value = 'normal';
          autoGenerateProgram();
          for(let w = 1; w <= 9; w++){
            for(let d = 0; d < 7; d++){
              for(const campo of ['fuerza', 'skills', 'wod']){
                const el = document.getElementById(`day_w${w}_d${d}_${campo}`);
                if(!el) continue;
                const textoOriginal = el.value || '';
                let texto = textoOriginal;
                for(const frase of safeCollisions) texto = texto.split(frase).join('');
                for(const baneado of ban){
                  if(texto.includes(baneado)){
                    violations.push({ focus, level, equipment, w, d, campo, baneado, texto: textoOriginal.slice(0, 200) });
                  }
                }
              }
            }
          }
        }
      }
    }
    return violations;
  }, safeCollisions);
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

    const violations = await runSweep(page, SAFE_COLLISIONS);
    assert.strictEqual(violations.length, 0,
      `Restricción de codo violada en texto generado (primeras 5 de ${violations.length}):\n${JSON.stringify(violations.slice(0,5), null, 2)}`);

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — restriction-elbow-sweep: generando 9 semanas x 5 días en Fuerza/Gimnasia/Musculación/CrossFit/General (principiante+avanzado, completo+limitado), ningún texto generado con restricción de codo contiene un movimiento que esa restricción debería evitar.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
