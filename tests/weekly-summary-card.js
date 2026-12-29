'use strict';
// Mejora chica de experiencia del alumno (seguimos en esta línea mientras
// el cobro multi-coach queda en stand by): resumen de la semana para
// compartir — mismo formato de tarjeta que la de un PR (canvas 1080x1080,
// marca del coach), pero con el resumen de los últimos 7 días en vez de un
// solo récord, disponible siempre desde el Home (no solo al lograr un PR).
//
// Cubre:
// 1. _getWeeklySummaryStats(): cuenta los días con actividad y los
//    resultados cargados dentro de la ventana de 7 días (no cuenta nada
//    fuera de ese rango).
// 2. shareWeeklySummary(): abre el overlay y dibuja los 2 números + el
//    texto singular/plural correcto, usando la marca real del coach.
// 3. Regresión: compartir un PR real sigue diciendo "Nuevo PR" (no
//    "Mi semana") en el título/texto del share nativo, y el nombre de
//    archivo sigue siendo "...-pr-...", no "...-semana-...".
// 4. El botón "Compartir mi semana" solo se muestra a un alumno, nunca a
//    un coach.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8189;

function buildMockFn(activityByTable){
  function chain(table){
    const rows = (activityByTable && activityByTable[table]) || [];
    const api = {
      select(){ return api; }, eq(){ return api; }, gte(){ return api; },
      then(resolve){ resolve({ data: rows, error: null, count: rows.length }); },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

function localDateStrNDaysAgo(n){
  const d = new Date(); d.setDate(d.getDate() - n);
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

    // --- 1. _getWeeklySummaryStats(): solo cuenta dentro de la ventana de 7 días ---
    const caso1 = await page.evaluate(async (dias) => {
      currentUser = { id: 'user-1' };
      sb = window.__buildMock({
        scores: [{ id: 1, created_at: dias[0] + 'T10:00:00Z' }, { id: 2, created_at: dias[2] + 'T10:00:00Z' }],
      });
      return await _getWeeklySummaryStats('user-1');
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1), localDateStrNDaysAgo(2)]);
    assert.strictEqual(caso1.diasEntrenados, 2, 'Debería contar 2 días con actividad (hoy y hace 2 días)');
    assert.strictEqual(caso1.resultadosCargados, 2, 'Debería contar 2 resultados cargados');

    // --- 2. shareWeeklySummary(): abre el overlay y dibuja los números + marca ---
    const caso2 = await page.evaluate(async (dias) => {
      currentUser = { id: 'user-1' };
      currentProfile = { full_name: 'Javiera López' };
      _brandProfile = { brand_name: 'Box Andes', brand_handle: '@boxandes', brand_color: '#00AEEF' };
      sb = window.__buildMock({
        scores: [{ id: 1, created_at: dias[0] + 'T10:00:00Z' }, { id: 2, created_at: dias[1] + 'T10:00:00Z' }, { id: 3, created_at: dias[1] + 'T15:00:00Z' }],
      });
      const textosDibujados = [];
      const origFillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text, ...rest){ textosDibujados.push(text); return origFillText.call(this, text, ...rest); };
      shareWeeklySummary();
      return new Promise((resolve) => setTimeout(() => {
        CanvasRenderingContext2D.prototype.fillText = origFillText;
        resolve({
          overlayDisplay: getComputedStyle(document.getElementById('prShareOverlay')).display,
          textosDibujados,
          kind: _shareCardKind,
        });
      }, 400));
    }, [localDateStrNDaysAgo(0), localDateStrNDaysAgo(1)]);
    assert.strictEqual(caso2.overlayDisplay, 'flex', 'shareWeeklySummary() debería abrir el overlay de compartir');
    assert.strictEqual(caso2.kind, 'semana');
    assert.ok(caso2.textosDibujados.includes('2'), `Debería dibujar "2" (días entrenados), salió: ${JSON.stringify(caso2.textosDibujados)}`);
    assert.ok(caso2.textosDibujados.includes('3'), `Debería dibujar "3" (resultados cargados), salió: ${JSON.stringify(caso2.textosDibujados)}`);
    assert.ok(caso2.textosDibujados.includes('DÍAS ENTRENADOS'), 'Con 2 días debería decir "DÍAS ENTRENADOS" (plural)');
    assert.ok(caso2.textosDibujados.includes('RESULTADOS CARGADOS'), 'Con 3 resultados debería decir "RESULTADOS CARGADOS" (plural)');
    assert.ok(caso2.textosDibujados.includes('Javiera López'), 'Debería incluir el nombre del alumno');
    assert.ok(caso2.textosDibujados.includes('BOX ANDES'), 'Debería usar la marca real del coach, no "CSL-Fit"');

    // --- 3. Regresión: compartir un PR real sigue diciendo "Nuevo PR", no "Mi semana" ---
    const caso3 = await page.evaluate(async () => {
      document.getElementById('prShareOverlay').style.display = 'none';
      _brandProfile = { brand_name: 'Box Andes' };
      _showPrShareCard('Deadlift', '150.0 kg');
      await new Promise((resolve) => setTimeout(resolve, 300));
      let shareCallArgs = null;
      navigator.canShare = () => true;
      navigator.share = async (data) => { shareCallArgs = data; };
      await new Promise((resolve) => {
        sharePrImage();
        setTimeout(resolve, 300);
      });
      return { kind: _shareCardKind, fileName: shareCallArgs && shareCallArgs.files[0].name, title: shareCallArgs && shareCallArgs.title };
    });
    assert.strictEqual(caso3.kind, 'pr', 'Compartir un PR real debería dejar _shareCardKind en "pr"');
    assert.ok(/-pr-/.test(caso3.fileName), `El nombre de archivo de un PR debería decir "-pr-", salió: "${caso3.fileName}"`);
    assert.ok(/Nuevo PR/.test(caso3.title), `El título debería seguir diciendo "Nuevo PR", salió: "${caso3.title}"`);

    // --- 3b. Y compartir el resumen semanal usa nombre de archivo y título distintos ---
    const caso3b = await page.evaluate(async (dias) => {
      sb = window.__buildMock({ scores: [{ id: 1, created_at: dias[0] + 'T10:00:00Z' }] });
      document.getElementById('prShareOverlay').style.display = 'none';
      shareWeeklySummary();
      await new Promise((resolve) => setTimeout(resolve, 300));
      let shareCallArgs = null;
      navigator.canShare = () => true;
      navigator.share = async (data) => { shareCallArgs = data; };
      await new Promise((resolve) => {
        sharePrImage(); // el botón "Compartir" del overlay llama siempre a esta misma función
        setTimeout(resolve, 300);
      });
      return { fileName: shareCallArgs && shareCallArgs.files[0].name, title: shareCallArgs && shareCallArgs.title };
    }, [localDateStrNDaysAgo(0)]);
    assert.ok(/-semana-/.test(caso3b.fileName), `El nombre de archivo del resumen semanal debería decir "-semana-", salió: "${caso3b.fileName}"`);
    assert.ok(/Mi semana/.test(caso3b.title), `El título debería decir "Mi semana", salió: "${caso3b.title}"`);

    // --- 4. El botón "Compartir mi semana" solo se muestra a un alumno ---
    const caso4 = await page.evaluate(async () => {
      function chain(){
        const api = {
          select(){ return api; }, eq(){ return api; }, neq(){ return api; },
          is(){ return api; }, order(){ return api; }, in(){ return api; },
          limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
          async single(){ return { data: null, error: { message: 'n/a' } }; },
          async maybeSingle(){ return { data: { id: 'u1', role: 'coach' }, error: null }; },
          then(resolve){ resolve({ data: [], error: null }); },
        };
        return api;
      }
      sb = { from: () => chain() };
      await onLoggedIn({ id: 'u1', email: 'coach@test.com' });
      return getComputedStyle(document.getElementById('homeShareWeekBtn')).display;
    });
    assert.strictEqual(caso4, 'none', 'Un coach no debería ver el botón de compartir la semana');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — weekly-summary-card: el resumen semanal cuenta bien los días/resultados dentro de la ventana de 7 días, usa la marca real del coach, y no pisa el flujo de compartir un PR (archivo/título siguen siendo distintos).');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
