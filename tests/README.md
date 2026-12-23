# Tests

Scripts de Node simples con Playwright — sin framework de testing ni paso de build. Cada archivo se corre directo:

```
node tests/smoke-views.js
node tests/crossfit-generator.js
node tests/signup-flow.js
node tests/wod-quality.js
node tests/monthly-recap.js
node tests/trial-feature.js
node tests/install-banner.js
node tests/branding-fallback.js
node tests/ranking-type-mismatch.js
node tests/muscle-groups.js
node tests/movs-jump-links.js
node tests/athletes-list-xss.js
node tests/hyrox-generator.js
node tests/hyrox-station-log.js
node tests/hyrox-pft.js
node tests/hyrox-jump-links.js
node tests/athlete-name-fallback.js
node tests/payment-log.js
node tests/payment-due-banner.js
node tests/community-feed.js
node tests/first-steps-checklist.js
node tests/inactivity-banner.js
node tests/athlete-search.js
node tests/revenue-summary.js
node tests/bar-analysis-power-csv.js
node tests/bar-analysis-compare.js
node tests/startup-performance.js
node tests/generator-wod-variety.js
node tests/crossfit-restriction-benchmarks.js
node tests/hyrox-core-variety.js
node tests/bar-analysis-pose.js
```

No hace falta levantar ningún servidor a mano: cada test sirve `index.html` en memoria con `tests/lib/harness.js`.

## Qué cubre cada uno

- **smoke-views.js** — recorre las 16 vistas de la app para 3 personas (coach, alumno coacheado, alumno solo-seguimiento) y falla si alguna tira un error de página. Red de seguridad amplia: ¿algo rompió CUALQUIER vista al tocarla?
- **crossfit-generator.js** — regresión de 2 bugs reales de variabilidad: repetición de Fuerza/Skills en el borde entre semanas, y el pool de movimientos "agotado" que no activaba la red de respaldo por culpa de la ponderación por nivel.
- **signup-flow.js** — regresión del bug de producción donde los alumnos aparecían como "Alumno" genérico en Mensajes: el nombre tiene que viajar en los metadatos del signUp y, si hay sesión activa, escribirse también directo en `profiles`.
- **wod-quality.js** — regresión de 2 bugs reales de calidad de WOD reportados con captura: un hold estático (L-sit, Handstand Hold, etc.) como único contenido de un "For Time" Single, y 7 movimientos de alto volumen (Wall Ball, Double Unders, Toes-to-Bar, Chest-to-Bar Pull-up, Kipping Pull-up, GHD Sit-up) capados a 3-6 reps por tener escalera de sustitución para principiante.
- **monthly-recap.js** — la tarjeta "Tu resumen del mes" de Home (análisis de venta a alumnos: "llevar registros mensuales"). Cubre delta de peso/grasa vs. el mes anterior, PRs del mes calendario deduplicados por movimiento, conteo de días activos, y el estado vacío (debe mostrar CTAs, nunca quedar en blanco).
- **trial-feature.js** — semana de prueba gratis (gancho de venta). Cubre que "Iniciar prueba" escribe trial_ends_at=hoy+7 con el mismo patrón seguro de update, y que el aviso al alumno en Home solo aparece cuando importa (<=2 días o vencida, nunca con días de sobra) — nada bloquea el acceso automáticamente, es un recordatorio nomás.
- **install-banner.js** — el banner de "instalar la app" (auditoría de "apertura/primera vista"). Antes reaparecía en TODAS las cargas de página aunque se tocara "Ahora no" — cubre que el cooldown de 7 días en localStorage lo mantiene oculto entre recargas, y que vuelve a aparecer una vez vencido.
- **branding-fallback.js** — el encabezado de marca (auditoría de "apertura/primera vista"). Un alumno sin coach vinculado (coach_id null — pasa con "Sacar de mi lista", o con una cuenta huérfana del link mágico) mostraba su PROPIO nombre como si fuera su coach ("Coach Daniel"). Cubre que sin coach vinculado queda el default "CSL Training / Coach Luis Casali", y que con coach vinculado se sigue mostrando la marca de ESE coach.
- **ranking-type-mismatch.js** — el Ranking (coach). Si dos alumnos comparten el nombre de un movimiento pero uno lo cargó con un score_type distinto (typo, u otro ejercicio con el mismo nombre), esa entrada podía ganar la medalla de oro con un valor sin sentido (un "102" de carga leído como "01:42" de tiempo). Cubre que la entrada con tipo distinto queda excluida, y el ranking entre tiempos reales queda correcto.
- **muscle-groups.js** — los grupos musculares en Movimientos (pedido: "que en los ejercicios salieran los grupos musculares", luego "que eso salga primero... al fondo se pierde"). Cubre cobertura completa (todo movimiento del catálogo tiene un grupo asignado, sin sobrantes), que el badge se renderiza en la lista, y que los chips de filtro por grupo filtran y des-filtran correctamente.
- **movs-jump-links.js** — los accesos directos ("Saltar a: Cómo escalar · Girls WODs · Hero WODs · Conversión de cardio") en el header pegajoso de Movimientos — mismo pedido de encontrar sin scrollear, aplicado a las secciones de referencia que no son ejercicios individuales. Cubre que cada link hace scroll hasta la tarjeta correcta.
- **athletes-list-xss.js** — auditoría de seguridad (XSS) en la lista de Alumnos del coach. El nombre del alumno (full_name) es texto libre que el propio alumno elige al registrarse, y se renderizaba sin escapar en la fila visible (sí se escapaba, dos líneas más abajo, para el aria-label del mismo campo). Cubre que un nombre con HTML/JS (`<img src=x onerror=...>`) queda escapado como texto y nunca se ejecuta en el navegador del coach.
- **hyrox-generator.js** — el generador automático de HYROX (pedido: "generador de HYROX de cero"). Cubre que genera sin errores para 3/4/5 días/semana, que la semana de test pone la simulación completa de carrera en el ÚLTIMO día (no repite la carrera entera varias veces en la misma semana — los días anteriores son de llegada fresca) y que menciona anotar el tiempo en la pestaña HYROX, y que hay variedad real de postas entre semanas.
- **hyrox-station-log.js** — postas sueltas de HYROX (pedido: "¿solo la carrera? O movimientos por separado también?"). Cubre que guardar una posta suelta escribe bien en `hyrox_station_logs`, que el gráfico de progreso por posta combina esos registros sueltos CON los splits que ya trae una carrera completa (`hyrox_results.splits`) para la misma posta, en orden cronológico, y que borrar funciona.
- **hyrox-pft.js** — el PFT de HYROX (pedido: "también al PFT, que es como la prueba oficial de Hyrox"). Se guarda en la misma tabla que la carrera completa (`hyrox_results`, `result_type='pft'`) — el riesgo real era que se mezclara con el historial/gráfico de carreras o viceversa. Cubre que un PFT guardado no aparece en el historial de carreras, que una carrera real no aparece en el historial de PFT, y que borrar un PFT funciona sin tocar las carreras.
- **hyrox-jump-links.js** — los accesos directos ("Saltar a: Carrera completa · Posta suelta · PFT · Postas oficiales") en HYROX — tras agregar postas sueltas y PFT la vista pasó de ~4 a 10 cards (~3400px), mismo pedido de encontrar sin scrollear que ya resolvimos en Movimientos. Cubre que cada link hace scroll hasta la tarjeta correcta.
- **athlete-name-fallback.js** — reporte real con captura: "¿cómo sé de quién son los mensajes?" — alumnos que se registraron ANTES del fix de "el formulario no pedía el nombre" (ver signup-flow.js) quedaron con full_name null para siempre, ese fix solo corrige registros nuevos. Cubre que la lista de Alumnos, la lista de Mensajes y el título del hilo caen a mostrar el email (nunca "Alumno" genérico) cuando falta el nombre, y que el coach puede corregirlo directo desde Mis Alumnos con el mismo update seguro (.eq('id',...).eq('coach_id',...)) que el resto de las acciones sobre un alumno.
- **payment-log.js** — historial de pagos alumno↔coach (pedido: "ver cómo llevo el registro de sus pagos" — antes `last_payment_date` solo guardaba la ÚLTIMA fecha, sin historial). Cubre que "Marcar pagado hoy" también deja una fila mínima en `payment_log`, que "+ con detalle" guarda monto/método/nota y actualiza `last_payment_date` SOLO si la fecha es la más reciente (no pisa un pago más nuevo con uno cargado después con fecha vieja), que el historial se lista bien (monto formateado, método, nota), y que borrar un pago usa el mismo patrón seguro `.eq('id',...).eq('coach_id',...)`.
- **payment-due-banner.js** — aviso de vencimiento de pago en Home del alumno (pedido: "sistema de aviso... en 14 días vence tu plan, avisar cuando se venció"), mismo criterio "recordatorio, no bloqueo" que trial-feature.js. Cubre los umbrales (oculto con 16+ días de sobra, visible a 14 días/el día que vence/ya vencido), que NO se muestra si el alumno nunca pagó (evita una alarma falsa el día 1 — eso ya lo ve el coach en Mis Alumnos) ni si no tiene coach vinculado (nadie a quién avisarle), y que "Avisarle a mi coach" manda el mensaje por el chat existente.
- **community-feed.js** — feed social entre alumnos de un mismo coach (análisis comparativo: "sin comunidad/feed social" frente a SugarWOD/HYROX AI). Diseño deliberado: una tabla chica aparte (`activity_feed`), nunca abrir `scores`/`hyrox_results` a los compañeros — solo se publican "momentos que ya cuentan como logro". Cubre que un nuevo PR de RM o de score publica en el feed y uno que NO es récord no publica nada, que guardar una carrera de HYROX siempre publica (no hace falta ser PR), que un alumno sin coach vinculado nunca publica nada (no hay "equipo"), y que la card de Home se oculta sin registros y se muestra con el formato correcto (nombre + logro) cuando sí hay.
- **first-steps-checklist.js** — checklist de "primeros pasos" en Home (análisis de activación: "el único CTA del día 1 es 1RM, no sirve a quien solo hace WODs/HYROX" + "sin checklist de primeros pasos"). Independiente del branching de récords de `renderHomeDashboard` — convive con el progreso ya cargado en vez de desaparecer apenas hay UN registro. Cubre que sin nada registrado aparecen los 4 pasos (1RM, WOD, composición corporal, HYROX) como pendientes, que con algunos hechos esos se marcan con ✓ y el resto sigue pendiente, que recién se oculta cuando los 4 están hechos, y que cada botón pendiente apunta a la vista correcta.
- **inactivity-banner.js** — aviso de inactividad en Home del propio alumno (análisis de activación: "nadie le avisa al alumno si lleva varios días sin entrar" — esa señal solo existía para el coach en Mis Alumnos). Reutiliza `getLastActivityMap` y el mismo umbral (>7 días) que ya usa el coach. Cubre que sin actividad NUNCA registrada no se muestra (eso es "recién empieza", lo cubre el checklist, no esto), que con actividad reciente tampoco, que pasados 7 días se muestra con el texto correcto, y que "Avisarle a mi coach" manda el mensaje por el chat existente.
- **athlete-search.js** — buscador en Mis Alumnos (análisis de experiencia del coach: "con un roster grande hay que scrollear toda la lista para encontrar a alguien"). El input vive fuera de `athletesList` a propósito, para no perderse en cada re-render. Cubre que filtra por nombre y por email, que sin coincidencias muestra el estado vacío (no una lista rota), y que el término de búsqueda sobrevive a un re-render completo de la lista (ej. después de "Marcar pagado hoy") en vez de borrarse solo.
- **revenue-summary.js** — resumen de facturación mensual en Mis Alumnos (análisis de experiencia del coach: "ya registras cada pago, pero no hay un 'cuánto cobré este mes' agregado"). Cubre que la card se oculta sin ningún pago ese mes, que suma solo los pagos CON monto (aclarando cuántos quedaron sin especificar en vez de ocultarlos), y que el filtro de fecha excluye de verdad los pagos de otro mes.
- **bar-analysis-power-csv.js** — potencia y exportar CSV en Análisis de Barra (pedido: "agregar características de una app de análisis de VBT como Arcus o WL analista"). La app ya tenía calibración + marcado manual + velocidad; esto reutiliza esos mismos datos sin tocar `_barComputeVelocities`. Cubre que sin peso cargado no se muestra potencia (opcional), que con peso la potencia pico/promedio son correctas (F=peso×9.81, P=F×v), que guardar incluye `weight_kg`, y que el CSV exportado tiene las columnas y valores esperados con y sin peso.
- **bar-analysis-compare.js** — comparar 2 análisis guardados y trayectoria coloreada por velocidad en Análisis de Barra. Cubre que los selects de comparación se llenan con los análisis guardados, que comparar arma ambos gráficos (trayectoria superpuesta normalizada por su propio rango de movimiento + velocidad por índice de punto) con la leyenda correcta, que elegir el mismo análisis en ambos lados avisa en vez de comparar, y que `drawBarTrajectory` sin calibración (análisis viejo) no rompe — sigue mostrando la trayectoria en un solo color.
- **startup-performance.js** — chequeo de rendimiento del arranque: el script de supabase-js (CDN externo) no tenía `defer` y bloqueaba el parseo de todo el documento hasta terminar de descargar. Cubre que el script ahora tiene `defer`, y que si `window.supabase` nunca llega a existir (CDN lento/bloqueado/caído — este mismo entorno de pruebas reproduce justo ese escenario) la app avisa con un error de conexión y botón de reintentar en vez de quedarse atascada para siempre en "Verificando sesión...".
- **generator-wod-variety.js** — auditoría de calidad del Generador Automático (enfoques Fuerza, Gimnasia y Musculación): el WOD de cierre se elegía de un pool chico (3-4 combos) con un índice que salía de un hash sin memoria de qué combo ya se usó esa semana — con varios días compartiendo el mismo dominio ('corto' es el más común), dos días distintos de la misma semana podían terminar con el WOD de cierre idéntico (confirmado por simulación: ~1 de cada 15 semanas). Cubre que, generando muchas semanas sin semana de test, ningún día de entrenamiento normal repite el WOD de cierre de otro día de la misma semana cuando el pool tiene alternativas reales.
- **crossfit-restriction-benchmarks.js** — re-auditoría de calidad del Generador (CrossFit/HYROX): los clásicos/benchmarks de nombre fijo (Single/Triplet/"WOD de la casa" vía `_crossfitPickClasico`, y el benchmark real de cada bloque de 4 semanas vía `_crossfit17cElegirBenchmark`) y las líneas de preparación de Skills (`CROSSFIT_SKILL_PROGRESION`) nunca pasaban por la restricción de lesión del atleta, aunque Fuerza/Skills del mismo día sí se sustituían correctamente — confirmado por simulación de 578 combinaciones (930 apariciones reales de un movimiento baneado). Cubre, llamando directo a las 3 funciones involucradas con las 3 restricciones y un barrido amplio de semana/día/bloque, que ninguna devuelve contenido que choque con la restricción.
- **hyrox-core-variety.js** — misma re-auditoría, en HYROX: el bloque de Fuerza de cada día (Carrera/Postas/Roxzone/Motor largo/Simulación) era un texto fijo ("Core: Plancha 3x40s · Dead Bug 3x10/lado") en todos los días y todas las semanas de cualquier programa, sin variar nunca — confirmado por simulación: 7.992 repeticiones en 28.884 días. Cubre que, generando varias semanas con varios días/semana, el Core varía y no repite entre días consecutivos de la misma semana.
- **bar-analysis-pose.js** — pose-tracking automático del cuerpo en Análisis de Barra (V1: detección + mediciones + overlay en vivo, sin calificación por IA ni export a video — ver `/root/.claude/plans/vectorized-toasting-cupcake.md`). No prueba la detección real con MediaPipe (necesita descargar el modelo desde internet), sino lo determinístico: `_computePoseAngles`/`_poseFrameAngles` calculan bien el ángulo de rodilla, codo e inclinación de espalda a partir de una geometría de prueba armada a mano, y el overlay (`redrawBarCanvas` + `_nearestPoseFrame`) no rompe nada con `barPoseFrames` vacío (compatibilidad con un análisis guardado antes de este cambio).

## Por qué existe esta carpeta

Antes estos tests vivían como scripts sueltos en el scratchpad de cada sesión de trabajo — que se borra entre sesiones (y una vez se borró a mitad de sesión por un reinicio del entorno, perdiendo horas de verificación). Guardarlos en el repo los hace sobrevivir.

## Si algo se rompe al correrlos

- Mismos 3 tests fallan todos por el mismo error raro (ej. "no se encontró el módulo playwright") → revisar `tests/lib/harness.js`, probablemente cambió algo del entorno (versión de Chromium, ruta de Playwright).
- Falla solo uno → revisar qué se tocó en `index.html` relacionado a ese test puntual.
