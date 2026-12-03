'use strict';
// Test de regresión del banner de instalación de PWA (pedido: revisar "la
// apertura de la app, primera vista"). Hallazgo real: beforeinstallprompt
// dispara el banner en TODAS las cargas de página — tocar "Ahora no" solo
// lo ocultaba para esa carga puntual, así que cualquiera que no instale la
// app (la mayoría, al menos al principio) lo veía de nuevo cada vez que
// abría la app, para siempre. Fix: cooldown de 7 días en localStorage.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8145;

async function dispatchInstallPrompt(page){
  await page.evaluate(() => {
    const ev = new Event('beforeinstallprompt', { cancelable: true });
    ev.prompt = () => {};
    window.dispatchEvent(ev);
  });
}
async function bannerVisible(page){
  return page.evaluate(() => getComputedStyle(document.getElementById('installBanner')).display !== 'none');
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForTimeout(250);

    await dispatchInstallPrompt(page);
    assert.strictEqual(await bannerVisible(page), true, 'El banner debería mostrarse la primera vez');

    await page.evaluate(() => dismissInstallBanner());
    assert.strictEqual(await bannerVisible(page), false, 'El banner debería ocultarse al tocar "Ahora no"');

    // Recarga (misma sesión de navegador — localStorage persiste, a diferencia
    // de la variable en memoria deferredInstallPrompt) y vuelve a disparar el
    // evento: NO debería reaparecer dentro del cooldown de 7 días.
    await page.reload();
    await page.waitForTimeout(250);
    await dispatchInstallPrompt(page);
    assert.strictEqual(await bannerVisible(page), false, 'El banner no debería reaparecer dentro de los 7 días de cooldown');

    // Simula que el cooldown ya venció.
    await page.evaluate(() => localStorage.setItem('cslInstallBannerDismissedUntil', String(Date.now() - 1000)));
    await page.reload();
    await page.waitForTimeout(250);
    await dispatchInstallPrompt(page);
    assert.strictEqual(await bannerVisible(page), true, 'El banner debería volver a aparecer una vez vencido el cooldown');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — install-banner: se muestra, se oculta al descartar, respeta el cooldown de 7 días, y reaparece al vencer.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
