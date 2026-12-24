# Mejoras de administración Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Compactar el panel, ordenar Participantes con criterios seguros y filtrar Evaluaciones, SUS y Resultados por rango de días de Ecuador con conteos y exportaciones alineadas.

**Architecture:** La interfaz mantiene los controles de fecha. El cliente filtra Resultados usando `finishedAt`. El backend de entrenamiento acepta rangos `desde`/`hasta` en Evaluaciones y SUS, aplica los límites diarios de `America/Guayaquil` sobre `submittedAt` y devuelve registros y conteos sin serializar fechas. No se cambian los esquemas Prisma.

**Tech Stack:** React, TypeScript, Tailwind v4, NestJS, Prisma, pnpm, Vitest y Jest existentes.

**Spec:** `docs/superpowers/specs/2026-12-21-admin-dashboard-improvements-design.md`

## Global Constraints

- No añadir dependencias ni modificar el esquema de base de datos.
- UI en español, identificadores nuevos en inglés.
- Interpretar las fechas en `America/Guayaquil`, ambos extremos inclusivos.
- La fecha de alta se muestra en la tabla administrativa de cuentas por autorización expresa del usuario el 2026-12-22; el seudónimo sigue fuera de esa respuesta. No exponer `submittedAt` en las respuestas administrativas de Evaluaciones y SUS.
- Mantener el CSV de Evaluaciones con ambos puntajes de cada participante coincidente, aunque solo una medición coincida con el rango.

## Review Focus

- Límites diarios en Ecuador: comprobar la inclusión de registros en ambas medianoches y exclusión inmediatamente fuera del rango en el backend.
- Rango invertido: la interfaz muestra error en español y no envía ni exporta resultados.
- Solo una fase dentro del rango: conservar el par visible/exportable, pero contar solo las fases coincidentes.
- Filtros combinados en Resultados: el total y el CSV respetan módulo y rango a la vez.
- Privacidad: respuestas JSON/CSV de Evaluaciones y SUS no contienen fecha, identidad ni `participantId`.

---

### Task 1: Filtros de fecha en APIs de Evaluaciones y SUS

**Files:**
- Modify: `backend/apps/entrenamiento/src/assessments/assessments.controller.ts`
- Modify: `backend/apps/entrenamiento/src/assessments/assessments.service.ts`
- Modify: `backend/apps/entrenamiento/src/sus/sus.controller.ts`
- Modify: `backend/apps/entrenamiento/src/sus/sus.service.ts`
- Create: query DTO files adjacent to the two controllers if needed for validation.
- Test: existing service/e2e suites only if an explicitly authorized test pass is requested.

**Interfaces:**
- Consumes: optional query dates `desde` and `hasta` as strict `YYYY-MM-DD` strings.
- Produces: `{ rows, participantCount, measurementCount }` for assessments and `{ rows, participantCount, responseCount }` for SUS. No serialized date fields.

- [x] Implement strict date input validation and convert open/inclusive day ranges to `America/Guayaquil` instants.
- [x] For assessments, identify participants with a PRE or POST in range, then return both phases for each matching pseudonym. Count only phase records inside the range.
- [x] For SUS, filter the existing one-per-version response by `submittedAt` and return row and participant counts.
- [x] Preserve current no-range behavior and serialized fields.
- [x] Run `pnpm lint:ci` and `pnpm build` from `backend/`.
- [x] Commit `9db3d4d` (`feat(results): filtrar evaluaciones y SUS por fecha`).

### Task 2: Rango, conteos y exportación en Evaluaciones, SUS y Resultados

**Files:**
- Modify: `frontend/src/components/AssessmentResults.tsx`
- Modify: `frontend/src/components/SusResults.tsx`
- Modify: `frontend/src/pages/Admin.tsx`
- Modify: `frontend/src/lib/api.ts`
- Modify: `frontend/src/lib/resultsCsv.ts` only if needed to keep selected rows aligned.

**Interfaces:**
- Consumes: T1 result envelopes and date-only filters from accessible native date inputs.
- Produces: compact Spanish filter bars; totals for distinct participants and matched records; CSVs matching the agreed visible set.

- [x] Add optional `desde`/`hasta` arguments to `fetchAssessmentResults` and `fetchSusResults` and model the T1 envelopes.
- [x] Convert local calendar selections in `America/Guayaquil` consistently; show localized validation for an inverted range.
- [x] In Results, filter by `finishedAt`, combine with module, count distinct pseudonyms and visible runs, and export the same visible runs.
- [x] In Assessments, show both phases for a matching participant and show matched measurement count. Export the same matched participant set with both phases.
- [x] In SUS, count distinct participants and matching responses and export the visible responses.
- [x] Keep clear-range controls, empty states, loading and error handling.
- [x] Keep the assessment date/export group right-aligned when it wraps to a new line, matching the SUS toolbar with `ml-auto`.
- [x] Run `pnpm typecheck`, `pnpm lint`, and `pnpm build` from `frontend/`.
- [x] Commit del trabajo de T2 y T3 junto en `666dc3f` (`feat(admin): filtrar y ordenar panel`). Los cambios comparten `Admin.tsx` y pasaron el conjunto de comprobaciones frontend.
- [x] Cerrar la alineación de Evaluaciones y repetir checks frontend en `30404ed` (`fix(admin): alinear filtros de evaluaciones`).

### Task 3: Espaciado y ordenamiento de Participantes

**Files:**
- Modify: `frontend/src/pages/Admin.tsx`

**Interfaces:**
- Consumes: current participant data and existing display fields.
- Produces: accessible sortable headers for name, email, account status and certificate status; name ascending by default.

- [x] Reduce vertical gaps above the tab list and tab content.
- [x] Add ascending/descending sort toggles on safe participant columns, with accessible labels and stable tie handling.
- [x] Keep the pseudonym absent from the participant list. The creation date was later authorized by the user and is tracked in Task 4.
- [x] Run `pnpm typecheck`, `pnpm lint`, and `pnpm build` from `frontend/`.
- [x] Commit del trabajo de T2 y T3 junto en `666dc3f` (`feat(admin): filtrar y ordenar panel`). Los cambios comparten `Admin.tsx` y pasaron el conjunto de comprobaciones frontend.

### Task 4: Fecha de creación en Participantes

**Files:**
- Modify: `backend/apps/identidad/src/admin/admin.service.ts`
- Modify: `backend/apps/identidad/src/admin/admin.service.spec.ts` (existing fixture and expectation only)
- Modify: `frontend/src/lib/api.ts`
- Modify: `frontend/src/pages/Admin.tsx`
- Modify: `frontend/src/pages/Admin.test.tsx` (existing fixture only)

**Interfaces:**
- Consumes: `Account.createdAt` existente.
- Produces: `AdminParticipant.createdAt` como ISO y columna «Creada el»/«Fecha de alta» mostrada como día, mes y año en `America/Guayaquil`.

- [x] Agregar `createdAt` a los campos y mapeo de vistas administrativas de cuenta.
- [x] Mostrar y ordenar la fecha en Participantes con el formato de fecha ya usado por el panel.
- [x] Ejecutar `pnpm lint:ci` y `pnpm build` en `backend/`, y `pnpm typecheck`, `pnpm lint` y `pnpm build` en `frontend/`.
- [x] Commit `a1c7db6` (`feat(admin): mostrar fecha de alta de participantes`) en la misma rama.

Verificación observada: backend `pnpm lint:ci` y `pnpm build` pasaron; frontend
`pnpm typecheck`, `pnpm lint` y `pnpm build` pasaron. Lint frontend mostró
advertencias preexistentes de Fast Refresh y dependencias de hooks. No se
ejecutaron suites ni se añadieron casos; solo se completaron fixtures y una
expectativa existentes para el campo requerido.

La selección y el ordenamiento de fecha de alta son una excepción aceptada por
el usuario el 2026-12-22; no se agrega el seudónimo a la API de identidad ni a
la tabla de Participantes.

## Functional checks pending

- Backend E2E `pnpm test:e2e` was identified as the existing contract check, but this session has not been authorized to add or run tests.
- Frontend and backend automated test commands remain unrun for the same reason.
