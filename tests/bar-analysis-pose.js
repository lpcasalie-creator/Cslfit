'use strict';
// Pose-tracking automático del cuerpo en Análisis de Barra (V1 sin IA/export
// — ver /root/.claude/plans/vectorized-toasting-cupcake.md). Cubre la parte
// que SÍ se puede probar de forma determinística en este harness sin red
// (la detección real con MediaPipe necesita descargar el modelo desde
// internet, fuera de alcance de un test así):
//
// 1. _computePoseAngles/_poseFrameAngles calculan bien el ángulo de rodilla,
//    codo e inclinación de espalda a partir de una geometría de prueba
//    armada a mano (no de un video real).
// 2. El overlay de pose (_nearestPoseFrame + redrawBarCanvas) no rompe nada
//    cuando barPoseFrames está vacío — compatibilidad con un análisis
//    guardado ANTES de este cambio, que nunca tuvo estos datos.

const assert = require('assert');
const { launchBrowser, serveIndexHtml } = require('./lib/harness');

const PORT = 8166;

async function main(){
  const server = await serveIndexHtml(PORT);
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext()).newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    const result = await page.evaluate(() => {
      const out = {};

      // Rodilla a 90°: cadera arriba del vértice, tobillo a un costado —
      // hip-knee vertical, knee-ankle horizontal.
      const kneeFrame = { shoulder:null, elbow:null, wrist:null,
        hip:{x:100,y:0}, knee:{x:100,y:100}, ankle:{x:200,y:100} };
      out.kneeAngle = _poseFrameAngles(kneeFrame).knee;

      // Codo totalmente extendido (180°): hombro, codo y muñeca en línea recta.
      const elbowFrame = { shoulder:{x:0,y:0}, elbow:{x:100,y:0}, wrist:{x:200,y:0},
        hip:null, knee:null, ankle:null };
      out.elbowAngleStraight = _poseFrameAngles(elbowFrame).elbow;

      // Codo doblado 90°.
      const elbowBent = { shoulder:{x:0,y:0}, elbow:{x:100,y:0}, wrist:{x:100,y:100},
        hip:null, knee:null, ankle:null };
      out.elbowAngleBent = _poseFrameAngles(elbowBent).elbow;

      // Espalda perfectamente vertical (0° respecto a la vertical).
      const backStraight = { shoulder:{x:100,y:0}, elbow:null, wrist:null,
        hip:{x:100,y:100}, knee:null, ankle:null };
      out.backLeanStraight = _poseFrameAngles(backStraight).backLean;

      // _computePoseAngles agrega mín/máx sobre varios cuadros.
      const frames = [
        { t:0, joints: kneeFrame },
        { t:1, joints: { ...kneeFrame, knee:{x:100,y:100}, hip:{x:150,y:0}, ankle:{x:200,y:100} } }, // rodilla más abierta
      ];
      out.rangeKnee = _computePoseAngles(frames).knee;

      // Canvas/contexto reales (no hace falta un <video> real: redrawBarCanvas
      // sólo lee barVideoEl.currentTime) para ejercitar redrawBarCanvas() de
      // punta a punta, como lo haría la app en vivo.
      barCanvasEl = document.createElement('canvas');
      barCanvasEl.width = 400; barCanvasEl.height = 300;
      barCtx = barCanvasEl.getContext('2d');
      barVideoEl = { currentTime: 0 };
      barCalibPoints = []; barPoints = [];

      // barPoseFrames vacío (análisis guardado ANTES de este cambio, o el
      // coach nunca corrió la detección automática): no debe tirar error.
      barPoseFrames = [];
      let threwEmpty = false;
      try { redrawBarCanvas(); } catch(e) { threwEmpty = true; out.emptyError = e.message; }
      out.threwOnEmptyPose = threwEmpty;

      // _nearestPoseFrame con datos: elige el cuadro de tiempo más cercano.
      barPoseFrames = [ { t:0, joints:kneeFrame }, { t:5, joints:kneeFrame } ];
      out.nearestAt1 = _nearestPoseFrame(1).t;
      out.nearestAt4 = _nearestPoseFrame(4).t;

      // barPoseFrames con datos reales: redrawBarCanvas() (overlay incluido)
      // tampoco debe tirar error, y debe terminar dibujando algo en el canvas.
      barVideoEl.currentTime = 0;
      let threwFull = false;
      try { redrawBarCanvas(); } catch(e) { threwFull = true; out.fullError = e.message; }
      out.threwOnFullPose = threwFull;
      const pixels = barCtx.getImageData(0,0,400,300).data;
      out.drewSomething = pixels.some(v => v !== 0);

      return out;
    });

    assert.ok(Math.abs(result.kneeAngle - 90) < 0.5, `Ángulo de rodilla esperado ~90°, salió ${result.kneeAngle}`);
    assert.ok(Math.abs(result.elbowAngleStraight - 180) < 0.5, `Codo extendido esperado ~180°, salió ${result.elbowAngleStraight}`);
    assert.ok(Math.abs(result.elbowAngleBent - 90) < 0.5, `Codo doblado esperado ~90°, salió ${result.elbowAngleBent}`);
    assert.ok(Math.abs(result.backLeanStraight - 0) < 0.5, `Espalda vertical esperada ~0°, salió ${result.backLeanStraight}`);
    assert.ok(result.rangeKnee && result.rangeKnee.min < result.rangeKnee.max,
      `_computePoseAngles debería dar un rango rodilla min<max con 2 cuadros distintos, salió ${JSON.stringify(result.rangeKnee)}`);
    assert.strictEqual(result.threwOnEmptyPose, false,
      `redrawBarCanvas() no debería tirar error con barPoseFrames vacío (compatibilidad con análisis guardados antes de este cambio): ${result.emptyError || ''}`);
    assert.strictEqual(result.nearestAt1, 0, `_nearestPoseFrame(1) debería elegir t=0 (más cercano), salió ${result.nearestAt1}`);
    assert.strictEqual(result.nearestAt4, 5, `_nearestPoseFrame(4) debería elegir t=5 (más cercano), salió ${result.nearestAt4}`);
    assert.strictEqual(result.threwOnFullPose, false,
      `redrawBarCanvas() no debería tirar error con barPoseFrames con datos: ${result.fullError || ''}`);
    assert.ok(result.drewSomething, 'redrawBarCanvas() debería haber dibujado el overlay de pose en el canvas');

    assert.strictEqual(pageErrors.length, 0, `Errores de página:\n${pageErrors.join('\n')}`);
    console.log('OK — bar-analysis-pose: los ángulos de rodilla/codo/espalda se calculan bien a partir de los joints, y el overlay de pose no rompe nada sin datos (compatibilidad con análisis guardados antes de este cambio).');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
