'use strict';
// Test de regresión de los accesos directos ("Saltar a:") en Movimientos —
// misma captura/pedido que motivó los chips de grupo muscular: la vista
// tiene ~19.000px, y las secciones de referencia que no son "ejercicios"
// individuales (Cómo escalar, Girls WODs, Hero WODs, Conversión de cardio)
// quedaban igual de perdidas al fondo, sin ningún acceso rápido. Cubre que
// cada link hace scroll hasta la tarjeta correcta.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8149;

async function jumpTo(page, texto){
  await page.evaluate((texto) => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === texto);
    btn.click();
  }, texto);
  // El scroll es 'smooth' sobre una distancia de miles de px — esperar lo
  // suficiente para que termine la animación antes de medir la posición
  // (un wait corto mide a mitad de camino y da un falso negativo).
  await page.waitForTimeout(1500);
}

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.evaluate(() => {
      sb = { from: () => ({ select(){ return this; }, eq(){ return this; }, then(r){ r({ data: [], error: null }); } }) };
      currentUser = { id: 'coach-1' };
      currentProfile = { role: 'coach' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('mov');
    });
    await page.waitForTimeout(300);

    const destinos = [
      { texto: 'Cómo escalar', cardId: 'movScalingCard' },
      { texto: 'Girls WODs', cardId: 'movGirlsCard' },
      { texto: 'Hero WODs', cardId: 'movHeroCard' },
      { texto: 'Conversión de cardio', cardId: 'movCardioCard' },
    ];
    for(const { texto, cardId } of destinos){
      await jumpTo(page, texto);
      const top = await page.evaluate((cardId) => document.getElementById(cardId).getBoundingClientRect().top, cardId);
      console.log(`"${texto}" -> #${cardId}: top=${top.toFixed(0)}px`);
      assert.ok(Math.abs(top) < 50, `"${texto}" debería dejar su tarjeta (#${cardId}) arriba de la pantalla (top≈0), quedó en ${top.toFixed(0)}px`);
    }

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — movs-jump-links: los 4 accesos directos ("Saltar a:") llevan a la tarjeta correcta.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
