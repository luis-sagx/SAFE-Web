# Mejoras del panel de administración

## Intención

Compactar la navegación y los controles del panel para que el supervisor pueda
revisar y exportar los datos del estudio con menos espacio desperdiciado. Añadir
ordenamiento seguro a Participantes y filtros por fecha a las vistas cuyos datos
se mantienen sin campos de identidad. La tabla de Participantes muestra
`Account.createdAt` por autorización expresa del usuario el 2026-12-22; el
seudónimo no forma parte de esa respuesta.

## Alcance y criterios de aceptación

- Reducir el espacio vertical entre el encabezado, las pestañas y el contenido.
- En Participantes, mostrar la fecha de creación de la cuenta con día, mes y año
  en hora de Ecuador, sin hora del día. Permitir ordenar también por esa fecha.
- En Evaluaciones, Encuesta SUS y Resultados, añadir un rango de fechas compacto.
- Resultados filtra en el cliente por fecha de finalización (`finishedAt`). El
  CSV contiene las mismas corridas que quedan visibles tras aplicar módulo y
  rango.
- Evaluaciones filtra en el servidor por las fechas de envío inicial y final
  (`submittedAt`). Se incluye una persona cuando cualquiera de sus dos
  mediciones cae dentro del rango. La tabla y el CSV conservan ambas
  puntuaciones para mantener la comparación. El contador de mediciones cuenta
  solo las fases dentro del rango.
- Encuesta SUS filtra en el servidor por `submittedAt`.
- Las tres vistas muestran al final participantes seudonimizados distintos y
  registros dentro del filtro: corridas, mediciones o respuestas según la vista.
- Mantener todas las reglas actuales de seudonimización y no modificar esquemas,
  migraciones ni datos persistidos.

## Fuera de alcance

- Cambios en la base de datos, nuevas columnas o migraciones.
- Incluir `submittedAt` en las respuestas JSON o CSV administrativas de
  Evaluaciones y SUS.
- Filtros persistidos en URL o guardados entre sesiones.
- Cambios en el formato estadístico existente de las exportaciones CSV, salvo
  restringir sus filas a los registros que corresponden al filtro acordado.

## Enfoques considerados

1. **Filtros en la vista con selección de fechas en servidor (elegido).**
   Resultados ya incluye fechas y se filtra en el navegador. Evaluaciones y SUS
   reciben parámetros de rango y devuelven registros filtrados y contadores,
   manteniendo `submittedAt` fuera de las respuestas. Se consultan columnas
   existentes, sin migración.
2. **Fechas en las respuestas y filtrado en navegador.** Evita consultas nuevas,
   pero expone `submittedAt` y contradice el contrato de privacidad vigente para
   las respuestas administrativas.

## Comportamiento y presentación

- Los campos de rango son `Desde` y `Hasta`, opcionales e inclusivos. Si una
  fecha queda vacía, el rango queda abierto por ese lado. Una acción `Limpiar`
  restablece ambos campos.
- La interfaz está en español y las fechas se muestran con formato `es-EC`.
  Los rangos se interpretan en la zona horaria de Ecuador continental,
  `America/Guayaquil`, aunque el navegador esté en otra zona. Ambos extremos
  incluyen el día completo.
- Si `Desde` queda después de `Hasta`, se muestra un error en español y no se
  consulta ni exporta un rango inválido.
- En Evaluaciones, el filtro determina qué participantes aparecen. Si coincide
  solo una fase, ambas puntuaciones permanecen en pantalla y en el CSV para
  conservar la comparación. El total de mediciones informa cuántas fases
  coincidieron con el rango.
- En SUS, cada respuesta corresponde a un participante por versión. En
  Resultados, un participante puede tener varias corridas.
- El texto largo de ayuda en Evaluaciones y SUS se reemplaza con una explicación
  corta; los botones de exportación quedan compactos junto a los filtros.
- Boceto para las vistas con filtro:

  ```text
  Descripción breve                         Desde [fecha] Hasta [fecha] [Limpiar] [Exportar CSV]
  Tabla de datos…
  Participantes: N · Registros en rango: M
  ```

- En Resultados, el rango convive con el filtro de módulo. En las tres vistas,
  cambiar cualquier filtro actualiza tabla, contadores y CSV al mismo tiempo.
- En Participantes, ordenar por nombre, correo, estado, certificado o fecha de
  creación, alternando ascendente/descendente. El nombre es el orden inicial.
  El ordenamiento se hace solo sobre la lista ya descargada y no añade llamadas
  API. La fecha de creación se muestra en la tabla por autorización expresa del
  usuario del 2026-12-22; el seudónimo permanece ausente.

## Límites de datos y privacidad

- `Account.createdAt` ya existe. Por indicación explícita del usuario el
  endpoint administrativo de cuentas lo devolverá como ISO y la interfaz lo
  presentará con formato `es-EC`, zona `America/Guayaquil`, día, mes y año.
  Esta nueva columna permite correlacionar identidades con el orden de registro
  y los seudónimos del estudio, una restricción de privacidad del diseño
  original que el usuario decidió cambiar el 2026-12-22.
- `Assessment.submittedAt` y `SusResponse.submittedAt` existen ya en los
  esquemas. Se usan para filtrar dentro de entrenamiento y no se agregan a las
  respuestas administrativas.
- Las respuestas anónimas continúan sin datos de identidad. En Participantes no
  se añade ni se expone el seudónimo.

## Verificación aplicable

- Frontend: `pnpm typecheck`, `pnpm lint`, `pnpm build`.
- Backend entrenamiento: `pnpm lint:ci`, `pnpm build`, más `pnpm test:e2e` para
  verificar el contrato sin exponer las fechas.
- Revisar pruebas de filtros/ordenamiento, contadores y exportación con rangos
  inclusivos y abiertos, y confirmar que ninguna fecha o identidad nueva aparece
  junto a seudónimos.

## Decisiones que quedan para implementación

- Extraer utilidades pequeñas para rango y orden solo si evita duplicación real
  entre estas vistas; no añadir dependencias.
- Usar el patrón de controles y tokens que ya tiene el panel, con textos de UI
  en español y nombres nuevos de código en inglés.
