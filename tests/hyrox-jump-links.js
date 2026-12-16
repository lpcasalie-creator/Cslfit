'use strict';
// Test de regresión de los accesos directos ("Saltar a:") en HYROX — tras
// agregar postas sueltas y PFT la vista pasó de ~4 a 10 cards (~3400px),
// mismo criterio que los accesos directos de Movimientos: encontrar sin
// scrollear todo. Cubre que cada link hace scroll hasta la tarjeta correcta.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8151;

async function jumpTo(page, texto){
  await page.evaluate((texto) => {
    const a = Array.from(document.querySelectorAll('#hyrox a')).find(el => el.textContent.trim() === texto);
    a.click();
  }, texto);
  // Mismo criterio que movs-jump-links.js: el scroll es 'smooth', esperar
  // lo suficiente para que termine antes de medir (si no, falso negativo).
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
      function chain(){
        const api = {
          select(){ return api; }, eq(){ return api; }, neq(){ return api; },
          is(){ return api; }, order(){ return api; }, in(){ return api; },
          limit(){ return api; }, gte(){ return api; }, lte(){ return api; },
          then(resolve){ resolve({ data: [], error: null }); },
        };
        return api;
      }
      sb = { from: () => chain() };
      currentUser = { id: 'a1' };
      currentProfile = { role: 'athlete', full_name: 'Ejemplo' };
      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appRoot').style.display = 'block';
      showView('hyrox');
    });
    await page.waitForTimeout(300);

    const destinos = [
      { texto: 'Carrera completa', cardId: 'hyroxRaceCard' },
      { texto: 'Posta suelta', cardId: 'hyroxStationCard' },
      { texto: 'PFT', cardId: 'hyroxPftCard' },
      { texto: 'Postas oficiales', cardId: 'hyroxStandardsCard' },
    ];
    for(const { texto, cardId } of destinos){
      await jumpTo(page, texto);
      const top = await page.evaluate((cardId) => document.getElementById(cardId).getBoundingClientRect().top, cardId);
      console.log(`"${texto}" -> #${cardId}: top=${top.toFixed(0)}px`);
      assert.ok(Math.abs(top) < 50, `"${texto}" debería dejar su tarjeta (#${cardId}) arriba de la pantalla (top≈0), quedó en ${top.toFixed(0)}px`);
    }

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — hyrox-jump-links: los 4 accesos directos ("Saltar a:") llevan a la tarjeta correcta.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
