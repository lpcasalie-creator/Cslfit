'use strict';
// Pedido de Luis (mejoras chicas de experiencia del alumno + contenido
// gratis para la marca CSL-Fit): al lograr un PR de verdad, se genera una
// tarjeta visual de marca (canvas 1080x1080) lista para compartir o
// descargar — mismo criterio que ya dispara el toast "¡Nuevo récord!" en
// saveScore/saveRM (ver community-feed.js para ese criterio). Cubre:
//
// 1. Un nuevo PR de RM abre la tarjeta (_showPrShareCard) con el movimiento
//    y el peso ya formateado; un guardado que NO es récord no la abre.
// 2. Un nuevo PR de score abre la tarjeta con el movimiento y el resultado.
// 3. closePrShareCard() la vuelve a ocultar.
// 4. downloadPrImage() genera una descarga real del canvas (un <a download>).
// 5. sharePrImage() usa el Web Share API nativo si el navegador lo soporta
//    (navigator.canShare con archivos), y si no, cae a downloadPrImage().

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8183;

function buildMockFn(profile){
  function chain(table){
    const api = {
      select(){ return api; }, eq(){ return api; }, neq(){ return api; },
      is(){ return api; }, order(){ return api; }, in(){ return api; },
      limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
      async single(){ return { data: null, error: { message: 'n/a' } }; },
      async maybeSingle(){
        if(table === 'profiles') return { data: profile, error: null };
        return { data: null, error: null };
      },
      async insert(row){ return { data: [{ id: 'mock-id', ...row }], error: null }; },
      update(){ return api; },
      async upsert(row){ return { data: [row], error: null }; },
      async delete(){ return { data: null, error: null }; },
      then(resolve){ resolve({ data: [], error: null }); },
    };
    return api;
  }
  return { from: (t) => chain(t) };
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.addScriptTag({ content: `window.__buildMock = ${buildMockFn.toString()};` });

    const profile = { id:'a1', role:'athlete', plan:'tracking', full_name:'Daniel', coach_id:'coach-1', email:'daniel@test.com' };
    await page.evaluate((p) => {
      sb = window.__buildMock(p);
      currentUser = { id: 'a1', email: 'daniel@test.com' };
      currentProfile = p;
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      // Espía sobre _drawPrShareCard para capturar con qué se llamó, sin
      // perder el dibujo real (sigue llamando a la función original).
      window.__prShareCalls = [];
      const _orig = window._drawPrShareCard;
      window._drawPrShareCard = function(movement, resultText){
        window.__prShareCalls.push({ movement, resultText });
        return _orig(movement, resultText);
      };
    }, profile);

    // --- 1. RM: un nuevo PR abre la tarjeta; uno que no es PR, no ---
    await page.evaluate(() => { showView('rm'); });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      _rmHistCache = [{ movement:'Back Squat', rm:100, created_at:'2026-01-01' }];
      document.getElementById('rmMovement').value = 'Back Squat';
      currentWeightUnit = 'kg';
      lastRM = 110; // nuevo PR
    });
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    const caso1 = await page.evaluate(() => ({
      overlayVisible: getComputedStyle(document.getElementById('prShareOverlay')).display !== 'none',
      calls: window.__prShareCalls,
    }));
    assert.strictEqual(caso1.overlayVisible, true, 'Un nuevo PR de RM debería abrir la tarjeta para compartir');
    assert.strictEqual(caso1.calls.length, 1, 'Debería haberse dibujado la tarjeta una vez');
    assert.strictEqual(caso1.calls[0].movement, 'Back Squat');
    assert.strictEqual(caso1.calls[0].resultText, '110.0 kg', `El resultado debería venir formateado con fmtWeight, salió "${caso1.calls[0].resultText}"`);

    await page.evaluate(() => { closePrShareCard(); window.__prShareCalls = []; });
    await page.evaluate(() => {
      _rmHistCache = [{ movement:'Back Squat', rm:120, created_at:'2026-01-01' }];
      document.getElementById('rmMovement').value = 'Back Squat';
      lastRM = 100; // menos que el histórico — NO es PR
    });
    await page.evaluate(() => saveRM(document.querySelector('button[onclick="saveRM(this)"]')));
    await page.waitForTimeout(200);
    const caso1b = await page.evaluate(() => ({
      overlayVisible: getComputedStyle(document.getElementById('prShareOverlay')).display !== 'none',
      calls: window.__prShareCalls.length,
    }));
    assert.strictEqual(caso1b.overlayVisible, false, 'Un guardado que NO es récord no debería abrir la tarjeta');
    assert.strictEqual(caso1b.calls, 0, 'No debería haberse dibujado ninguna tarjeta');

    // --- 2. Scores: un nuevo PR abre la tarjeta ---
    await page.evaluate(() => { showView('scores'); window.__prShareCalls = []; });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      _scoresCache = [{ name:'Fran', result:'5:30', score_type:'time', category:'girls' }];
      document.getElementById('scoreCategory').value = 'custom';
      document.getElementById('scoreName').value = 'Fran';
      document.getElementById('scoreTypeSelect').value = 'time';
      document.getElementById('scoreResult').value = '4:12'; // más rápido = PR
    });
    await page.evaluate(() => saveScore(document.querySelector('button[onclick="saveScore(this)"]')));
    await page.waitForTimeout(200);
    const caso2 = await page.evaluate(() => ({
      overlayVisible: getComputedStyle(document.getElementById('prShareOverlay')).display !== 'none',
      calls: window.__prShareCalls,
    }));
    assert.strictEqual(caso2.overlayVisible, true, 'Un nuevo PR de score debería abrir la tarjeta para compartir');
    assert.strictEqual(caso2.calls[0].movement, 'Fran');
    assert.strictEqual(caso2.calls[0].resultText, '4:12');

    // --- 3. closePrShareCard() oculta la tarjeta ---
    await page.evaluate(() => closePrShareCard());
    const caso3 = await page.evaluate(() => getComputedStyle(document.getElementById('prShareOverlay')).display === 'none');
    assert.strictEqual(caso3, true, 'closePrShareCard() debería volver a ocultar la tarjeta');

    // --- 4. downloadPrImage() genera una descarga real del canvas ---
    const caso4 = await page.evaluate(() => new Promise((resolve) => {
      const clicks = [];
      const origCreateElement = document.createElement.bind(document);
      document.createElement = function(tag){
        const el = origCreateElement(tag);
        if(tag === 'a'){
          const origClick = el.click.bind(el);
          el.click = function(){ clicks.push({ href: el.href, download: el.download }); origClick(); };
        }
        return el;
      };
      downloadPrImage();
      setTimeout(() => { document.createElement = origCreateElement; resolve(clicks); }, 300);
    }));
    assert.strictEqual(caso4.length, 1, 'downloadPrImage() debería crear y clickear exactamente un <a download>');
    assert.ok(/^blob:/.test(caso4[0].href), `El link de descarga debería apuntar a un blob del canvas, salió "${caso4[0].href}"`);
    assert.ok(/^csl-fit-pr-\d{4}-\d{2}-\d{2}\.png$/.test(caso4[0].download), `El nombre de archivo debería seguir el patrón esperado, salió "${caso4[0].download}"`);

    // --- 5a. sharePrImage(): si el navegador soporta compartir archivos, lo usa ---
    const caso5a = await page.evaluate(() => new Promise((resolve) => {
      const shareCalls = [];
      navigator.canShare = () => true;
      navigator.share = async (data) => { shareCalls.push(data); };
      let descargoComoFallback = false;
      const origDownload = window.downloadPrImage;
      window.downloadPrImage = () => { descargoComoFallback = true; };
      sharePrImage();
      setTimeout(() => { window.downloadPrImage = origDownload; resolve({ shareCalls: shareCalls.length, descargoComoFallback }); }, 300);
    }));
    assert.strictEqual(caso5a.shareCalls, 1, 'Con navigator.canShare soportado, sharePrImage() debería llamar a navigator.share');
    assert.strictEqual(caso5a.descargoComoFallback, false, 'Si el share nativo funciona, no debería caer al fallback de descarga');

    // --- 5b. sharePrImage(): sin soporte, cae a downloadPrImage() ---
    const caso5b = await page.evaluate(() => new Promise((resolve) => {
      delete navigator.canShare;
      delete navigator.share;
      let descargoComoFallback = false;
      const origDownload = window.downloadPrImage;
      window.downloadPrImage = () => { descargoComoFallback = true; };
      sharePrImage();
      setTimeout(() => { window.downloadPrImage = origDownload; resolve(descargoComoFallback); }, 300);
    }));
    assert.strictEqual(caso5b, true, 'Sin Web Share API con archivos, sharePrImage() debería caer a downloadPrImage()');

    // --- 6. Multi-coach: con _brandProfile seteado, la tarjeta usa la marca
    // real del coach del alumno en vez de "CSL-FIT"/"@luis_casali" fijos ---
    const caso6 = await page.evaluate(() => new Promise((resolve) => {
      _brandProfile = { brand_name: 'Box Andes', brand_handle: '@boxandes', brand_color: '#00AEEF' };
      const textosDibujados = [];
      const estilosUsados = [];
      const origFillText = CanvasRenderingContext2D.prototype.fillText;
      const origFillStyleDescriptor = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'fillStyle');
      CanvasRenderingContext2D.prototype.fillText = function(text, ...rest){
        textosDibujados.push(text);
        return origFillText.call(this, text, ...rest);
      };
      Object.defineProperty(CanvasRenderingContext2D.prototype, 'fillStyle', {
        set(v){ estilosUsados.push(v); origFillStyleDescriptor.set.call(this, v); },
        get(){ return origFillStyleDescriptor.get.call(this); },
      });
      _drawPrShareCard('Deadlift', '150.0 kg').then(() => {
        CanvasRenderingContext2D.prototype.fillText = origFillText;
        Object.defineProperty(CanvasRenderingContext2D.prototype, 'fillStyle', origFillStyleDescriptor);
        _brandProfile = null;
        resolve({ textosDibujados, estilosUsados });
      });
    }));
    assert.ok(caso6.textosDibujados.includes('BOX ANDES'), `Debería dibujar el nombre de marca del coach ("BOX ANDES"), salió: ${JSON.stringify(caso6.textosDibujados)}`);
    assert.ok(!caso6.textosDibujados.includes('CSL-FIT'), 'No debería dibujar "CSL-FIT" cuando hay una marca de coach distinta');
    assert.ok(caso6.textosDibujados.includes('@boxandes'), 'Debería dibujar el @handle del coach en vez de "@luis_casali"');
    assert.ok(caso6.estilosUsados.includes('#00AEEF'), 'Debería usar el brand_color del coach como acento en vez de "#CCFF00" fijo');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — pr-share-card: un PR de verdad (RM o Scores) abre la tarjeta de marca para compartir/descargar, y respeta el Web Share API nativo cuando existe.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
