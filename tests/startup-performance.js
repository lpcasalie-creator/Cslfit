'use strict';
// Test de regresión del chequeo de rendimiento: el script de supabase-js
// (CDN externo) no tenía `defer` — bloqueaba el parseo de TODO el documento
// (la hoja de estilos de la tipografía, el <body> entero) hasta terminar de
// descargar. Con `defer`, el arranque real de la app (crear `sb` + llamar
// initAuth()) se movió a un listener de DOMContentLoaded, porque un script
// `defer` siempre termina de ejecutarse ANTES de que ese evento se dispare
// — así `window.supabase` ya existe cuando ese código corre. Cubre:
// 1. El <script> de supabase-js tiene el atributo `defer`.
// 2. Si `window.supabase` nunca llega a existir (CDN bloqueado/caído — el
//    mismo escenario que motivó este chequeo, y que este propio entorno de
//    pruebas reproduce solo porque bloquea ese host), la app muestra el
//    error de conexión con botón de reintentar, en vez de quedarse
//    atascada para siempre en "Verificando sesión...".
// 3. El resto del arranque (que no depende de supabase) sigue funcionando
//    igual: el banner de offline/online se actualiza correctamente.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8162;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    // --- 1. El script de supabase-js tiene defer ---
    const hasDefer = await page.evaluate(() => {
      const s = document.querySelector('script[src*="supabase-js"]');
      return !!s && s.defer === true;
    });
    assert.strictEqual(hasDefer, true, 'El script de supabase-js debería tener el atributo defer (no bloquear el parseo del documento)');

    // --- 2. Sin window.supabase disponible, muestra el error de conexión
    //        (no se queda atascado en "Verificando sesión...") ---
    // Este propio entorno de pruebas bloquea cdn.jsdelivr.net, así que
    // window.supabase genuinamente nunca llega a existir acá — reproduce
    // exactamente el escenario real (CDN lento/bloqueado/caído) sin
    // necesidad de simularlo a mano.
    const supabaseLoaded = await page.evaluate(() => typeof window.supabase !== 'undefined');
    console.log('¿window.supabase cargó en este entorno de pruebas?', supabaseLoaded);
    await page.waitForTimeout(500); // margen para que el listener de DOMContentLoaded ya haya corrido
    const authLoadingHtml = await page.evaluate(() => document.getElementById('authLoading').innerHTML);
    console.log('Contenido de #authLoading:', authLoadingHtml);
    if(!supabaseLoaded){
      assert.ok(authLoadingHtml.includes('No pudimos conectar'), 'Sin window.supabase, debería mostrar el error de conexión con botón de reintentar');
      assert.ok(authLoadingHtml.includes('Reintentar'), 'El error de conexión debería ofrecer un botón de reintentar');
    } else {
      console.log('(window.supabase sí cargó en este entorno — no se puede verificar la rama de error acá, pero no es una falla del fix)');
    }

    // --- 3. El resto del arranque (sin depender de supabase) sigue andando ---
    const offlineBannerHidden = await page.evaluate(() => getComputedStyle(document.getElementById('offlineBanner')).display === 'none');
    assert.strictEqual(offlineBannerHidden, true, 'Con conexión "online" en el navegador, el banner de offline debería estar oculto (_updateOfflineBanner corrió bien)');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — startup-performance: supabase-js carga con defer, y si el CDN no llega a cargar la app avisa con un error claro en vez de quedarse atascada.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
