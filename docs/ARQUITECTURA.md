# Arquitectura de la plataforma

**Proyecto:** Ambientes interactivos de simulación para educación de usuarios no técnicos frente a ciberamenazas en el Ecuador (Trabajo de Integración Curricular).

Este documento es **normativo**. Describe cómo está construida la plataforma y
cómo debe seguir construyéndose. Cualquier persona o agente de IA que vaya a
escribir código en este repositorio debe leerlo antes y ajustarse a él.

Documentos relacionados:

- `docs/justificacion-tecnologias.md` — por qué se eligió cada tecnología, con fuentes.
- `docs/superpowers/specs/2026-07-25-escenarios-ciberamenazas-design.md` — diseño pedagógico de los 35 escenarios.
- `docs/ANEXO-2-...md` — perfil del trabajo, objetivos y metodología del estudio.

---

## 1. Qué es esto, en una frase

Una aplicación web donde un participante **se registra con su nombre, apellido,
correo y cédula**, juega **escenarios simulados de fraude** que registran cada
decisión, y el supervisor consulta esos resultados —**identificados solo por un
seudónimo**— junto con una evaluación inicial y una final de reconocimiento de
amenazas, aplicadas dentro de la plataforma.

De ahí salen las tres restricciones que gobiernan todo lo demás:

1. **Es un instrumento de investigación.** Un resultado perdido o mal formado es
   un dato perdido del estudio. La validación y el registro de corridas no son
   negociables.
2. **Los datos personales no llegan al análisis.** Sirven para dar acceso y
   nada más: los resultados identifican cada fila con un seudónimo (`P001`) y
   la cédula ni siquiera se almacena (§7.1). La separación estructural entre
   servicios (§2.1) es lo que lo garantiza, no un borrado posterior.
3. **La usan personas no técnicas.** La interfaz se mantiene simple y en
   lenguaje claro; los escenarios simulan, nunca conectan con sistemas reales.

---

## 2. Arquitectura general: dos microservicios tras un gateway

La lógica de aplicación está partida en **dos servicios cortados por
sensibilidad del dato**, no por capas ni por tamaño. Todo se despliega en un
servidor propio mediante contenedores.

```
                          Navegador
                              │  HTTPS
                    ┌─────────▼──────────┐
                    │  web · Nginx :8080 │   SPA + gateway
                    └─────────┬──────────┘
                    ┌─────────┴─────────┐
              /api/auth/*          /api/runs/* y /api/assessments/*
                    │                   │
             ┌──────▼──────┐    ┌───────▼────────┐
             │  identidad  │    │  entrenamiento │
             │    :3001    │    │     :3002      │
             │ PII · JWT   │    │ corridas       │
             └──────┬──────┘    └───────┬────────┘
                    │                   │
             ┌──────▼───────────────────▼────────┐
             │  db · PostgreSQL (sin puerto host)│
             │   safeweb_identidad              │
             │     schema identidad ← rol propio│
             │   safeweb_entrenamiento          │
             │     schema entrenamiento        │
             └───────────────────────────────────┘
```

Decisiones estructurales que **no** se cambian sin actualizar este documento:

| Decisión | Motivo |
|---|---|
| Frontend y servicios comparten origen; Nginx enruta por prefijo | Elimina CORS en producción y evita exponer los servicios directamente. |
| `db`, `identidad` y `entrenamiento` no publican puertos al host | Solo `web` es alcanzable desde afuera. Reduce la superficie expuesta del servidor propio. |
| Los dos servicios **no se llaman entre sí** | El JWT lleva todo lo que ambos necesitan. Si `identidad` cae, las corridas en curso se siguen registrando. |
| Una base lógica y un **rol de Postgres por servicio**, sin permisos cruzados | Es lo que convierte la regla de privacidad en una imposibilidad técnica (§2.1). |
| El catálogo de escenarios vive en el frontend, no en la base | El contenido no es dato sensible ni cambia por usuario; meterlo en la base agregaría una capa sin beneficio. |

### 2.1 El corte es por sensibilidad del dato

- **`identidad`** es el único que conoce nombre, apellido, correo y contraseña.
- **`entrenamiento`** conoce `participantId` (un uuid opaco) y `participantSeq`
  (el seudónimo del análisis). Los dos llegan **dentro del JWT**, no de una
  consulta. Guarda también el rango de edad, género y respuestas de las
  evaluaciones con ese identificador, separados de los datos de acceso.

Consecuencia: `GET /api/runs/resultados` **no puede** filtrar nombre, correo
o cédula. No hay tabla que consultar, no hay llave foránea que seguir, y el
rol de Postgres de `entrenamiento` recibe `permission denied` al intentar
conectarse a la base de `identidad`, incluso con SQL crudo. Antes esto lo sostenía un `select` bien escrito
más una prueba unitaria; ahora lo sostiene la arquitectura, y hay un paso de
CI que lo verifica contra la base real. Esta separación estructural es la
garantía de separación del dato de análisis; no depende de un borrado
posterior sobre `identidad`.

### 2.2 Lo que este corte cuesta

Se declara para que no aparezca como sorpresa:

1. **No hay `ON DELETE CASCADE`** de `Account` a `ScenarioRun`. Para el
   estudio es lo correcto —borrar la cuenta no debe borrar el dato que la
   persona aportó— pero deja de haber integridad referencial entre servicios.
2. **Dos servicios que operar**: dos health checks, dos imágenes, dos juegos de
   migraciones.

---

## 3. Estructura del repositorio

```
safe-web/
├── frontend/                 # SPA React + Vite + TypeScript (pnpm)
│   ├── src/
│   │   ├── components/       # UI compartida entre escenarios
│   │   │   ├── Campo.tsx          # campo de formulario
│   │   │   ├── RequireAuth.tsx
│   │   │   └── ui/                # StoryChoices, RiskGauge, …
│   │   ├── context/
│   │   │   └── AuthContext.tsx    # sesión del participante
│   │   ├── data/
│   │   │   └── catalogo.ts        # ← catálogo de secciones y escenarios
│   │   ├── hooks/
│   │   │   ├── useScenarioRun.ts  # ← registro de resultados
│   │   │   ├── useStoryEngine.ts  # motor de escenarios de grafo
│   │   │   ├── useCountdown.ts
│   │   │   └── useFlashTransition.ts
│   │   ├── lib/
│   │   │   ├── api.ts             # ← único punto de contacto con el API
│   │   │   └── pendingRuns.ts     # cola de reintento de corridas
│   │   ├── pages/                 # Login, Registro, Dashboard, Seccion
│   │   ├── secciones/<amenaza>/   # ← un archivo por escenario
│   │   ├── index.css              # ← tokens de diseño (@theme)
│   │   └── styles/
│   ├── tsconfig.json
│   ├── nginx.conf
│   └── Dockerfile
│
├── backend/                  # Monorepo NestJS con los dos servicios (pnpm)
│   ├── apps/
│   │   ├── identidad/        # ← registro, login, JWT, admin de cuentas
│   │   │   ├── src/{auth,admin,prisma}/
│   │   │   └── tsconfig.app.json
│   │   └── entrenamiento/    # ← corridas del estudio + resultados (JSON)
│   │       ├── src/{runs,prisma}/
│   │       └── tsconfig.app.json
│   ├── libs/
│   │   └── comun/            # ← JwtAuthGuard, @CurrentParticipant, ValidationPipe
│   ├── prisma/
│   │   ├── identidad/{schema.prisma,migrations/}
│   │   ├── entrenamiento/{schema.prisma,migrations/}
│   │   └── seed.mts          # crea la cuenta de supervisor
│   ├── prisma.identidad.config.ts
│   ├── prisma.entrenamiento.config.ts
│   ├── nest-cli.json         # modo monorepo
│   └── Dockerfile            # una imagen, ARG APP decide cuál arranca
│
├── db-init/                  # ← bases, roles y schemas por servicio
├── docs/
├── .github/workflows/ci.yml
├── docker-compose.yml
└── .env.example
```

### Reglas de dependencia

- `frontend/` y `backend/` son **proyectos independientes**, cada uno con su
  `package.json` y su `pnpm-lock.yaml`. No hay workspace compartido, no se
  importan archivos entre ellos. Lo único que comparten es el contrato HTTP.
- Dentro del frontend: `secciones/` puede importar de `components/`, `hooks/`,
  `lib/` y `context/`. **Nunca al revés.** Un componente compartido que sepa de
  un escenario concreto es un error de diseño.
- Ningún componente llama a `fetch` directamente: todo pasa por `src/lib/api.ts`.
- Dentro del backend: `apps/*` importa de `libs/comun` con el alias `@comun`.
  **`libs/comun` nunca importa de `apps/*`, y un servicio nunca importa archivos
  del otro.** Si algo tiene que viajar entre servicios, viaja en el JWT.
- `libs/comun` guarda **solo** lo que ambos necesitan de verdad: la verificación
  del token, el decorador que extrae al participante, la configuración del
  `ValidationPipe` y los helpers de transformación. No es un cajón de sastre —
  un archivo que solo usa un servicio vive en ese servicio.

El alias `@comun` se declara en `tsconfig.json` **sin extensión**
(`libs/comun/src/index`). Con `.ts` al final, tsc emite
`require(".../index.ts")` literal y el servicio no arranca.

### Gestor de paquetes

**pnpm en ambos proyectos**, con la versión fijada en `packageManager`. No
mezclar con npm ni yarn — un `package-lock.json` en este repositorio es un error.

Dos ajustes de `backend/pnpm-workspace.yaml` que **no se deben quitar**:

- `allowBuilds` para `prisma` y `@prisma/engines`: sin esto pnpm ignora sus
  scripts de instalación y el cliente no se genera.
- `publicHoistPattern: ['@prisma/*']`: el Prisma Client se genera fuera de
  `node_modules` (en `generated/prisma`), y con el `node_modules` aislado de
  pnpm no logra resolver `@prisma/client-runtime-utils`. Sin el hoisting, el
  API compila pero **falla al arrancar**.

---

## 4. El contrato de un escenario

Esta es la parte más importante del documento: es lo que permite construir 35
escenarios sin que se conviertan en 35 implementaciones distintas.

Un escenario son **dos cosas**: una entrada en el catálogo y un componente React.

### 4.1 Entrada en el catálogo (`frontend/src/data/catalogo.ts`)

```ts
{
  seccionId: 'smishing',
  escenarioId: 'cambio-numero',
  titulo: 'Cambio de número',
  descripcion: 'Un contacto conocido escribe desde otro número…',
  version: 1,
  naturaleza: 'fraude',      // 'fraude' | 'legitimo'
  dificultad: 1,             // 1..5
  espeja: null,              // id del escenario espejo, o null
  Component: lazy(() => import('../secciones/smishing/CambioNumero')),
}
```

El catálogo deriva `id = "<seccionId>/<escenarioId>"`. Ese id:

- es la clave que se guarda en la base de datos;
- **no puede cambiar** una vez que existan corridas registradas;
- solo admite minúsculas, números y guiones (el API lo valida con
  `/^[a-z0-9-]+\/[a-z0-9-]+$/`).

Reglas de contenido que vienen del diseño pedagógico:

- **Las seis secciones son fijas:** phishing, smishing, vishing, suplantación
  de identidad, estafa electrónica y físico. Un escenario nuevo entra en una de
  ellas; no se crean secciones nuevas sin actualizar este documento.
- **`titulo` describe la situación, jamás el veredicto.** «Un mensaje del
  colegio», nunca «Correo falso del colegio». El menú no puede delatar cuáles
  casos son fraude y cuáles son legítimos.
- `naturaleza` es metadato de análisis. **No se muestra en pantalla** antes del
  debrief.
- `version` sube en +1 cada vez que se edita el guion de un escenario ya
  publicado, para no mezclar corridas de versiones distintas en el análisis.

### 4.2 El componente del escenario

Vive en `frontend/src/secciones/<seccionId>/<NombreEscenario>.tsx`, con su
`.module.css` al lado si necesita estilos propios.

Reglas:

- **Asume que hay sesión.** `RequireAuth` ya lo garantiza; no repitas la
  comprobación ni redirijas al login por tu cuenta.
- Muestra al participante con `displayName` / `roleLabel` / `initials` de
  `useAuth()`. No inventes tu propio formato.
- Toda señal del fraude vive **dentro de la interfaz simulada**, no en el texto
  de instrucciones (regla del diseño pedagógico: el gesto de revisar es parte de
  lo que se aprende).
- El escenario nunca hace peticiones de red propias. Su única salida de datos es
  el registro de la corrida.

### 4.3 Registro de la corrida

Hay dos caminos según la mecánica del escenario.

**A) Escenario de grafo (el caso normal).** Se define un objeto `STORY` con
nodos y se usa `useStoryEngine`, que registra la corrida automáticamente. El
escenario declara su propio tipo de nodo para conservar el tipado:

```ts
interface ChatNode extends StoryNode {
  msgs?: Msg[]
}

const STORY: Story<ChatNode> = { … }

const engine = useStoryEngine(STORY, 'n1', 'smishing/cambio-numero')
```

Los nodos finales declaran su resultado con `kind`:

```ts
e_pago:     { kind: 'bad',     verdict: '…', outcome: 'prosa…' }  // → INCORRECTO
e_verifica: { kind: 'good',    verdict: '…', outcome: 'prosa…' }  // → CORRECTO
e_dudo:     { kind: 'partial', verdict: '…', score: 50 }          // → PARCIAL
```

**Cuidado con `outcome`:** es la prosa que narra el final, no el resultado. El
resultado que va al backend se deriva de `kind`, y solo se sobrescribe con el
campo `resultado`.

**B) Mecánica propia** (mapas de zonas, cuestionarios, temporizadores). Se usa
`useScenarioRun` directamente:

```ts
const run = useScenarioRun('fisico/foto')

run.recordDecision({ zona: 'monitor', accion: 'tapar' })
void run.finish({ endingId: 'todo-cubierto', outcome: 'CORRECTO' })
run.restart()
```

**Ningún escenario guarda resultados por su cuenta.** Un escenario que llame a
`createRun` directamente rompe el estudio en silencio: se salta la traza, la
versión y la guarda contra envíos duplicados.

### 4.4 Vocabulario de resultados

Tres valores, y solo tres. Corresponden a los tres finales del diseño
pedagógico:

| `outcome` | Escenario de fraude | Escenario legítimo | Puntaje por defecto |
|---|---|---|---|
| `CORRECTO` | Lo evitó verificando | Verificó y actuó | 100 |
| `PARCIAL` | Dudó pero cayó | Dudó y actuó tarde | 50 |
| `INCORRECTO` | Cayó | Desconfianza excesiva: no actuó | 0 |

La última fila es la que hace que el instrumento mida criterio y no
desconfianza: en un caso legítimo, **tratarlo como fraude y no actuar cuenta
como error**.

### 4.5 Checklist para agregar un escenario

1. Crear `frontend/src/secciones/<seccion>/<Nombre>.tsx`.
2. Agregar la entrada al array `ESCENARIOS` de `catalogo.ts` con su `lazy(...)`.
3. Registrar la corrida por la vía A o la B de §4.3.
4. Verificar que los tres finales existan y que cada uno mapee a un `outcome`.
5. Cerrar con debrief: señales reveladas, regla de oro y qué hacer si ya caíste.
6. `pnpm lint && pnpm build` en `frontend/` (el build incluye `tsc`).

**No hay que tocar `App.tsx`.** Las rutas se generan desde el catálogo.

---

## 5. Contrato del API

Prefijo global `/api` en ambos servicios. Todas las respuestas son JSON.
Nginx enruta por prefijo: `/api/auth/*`, `/api/admin/*` y `/api/certificados/*`
a `identidad`, `/api/runs/*` a `entrenamiento`.

| Método | Ruta | Servicio | Auth | Qué hace |
|---|---|---|---|---|
| `GET` | `/api/health` | ambos | — | Health check (Docker y CI). Nginx expone el de `identidad`. |
| `POST` | `/api/auth/register` | identidad | — | `{ nombre, apellido, email, cedula, password }` → `{ email, emailSent }`. Crea un registro pendiente e intenta solicitar el envío del enlace. Máx. 5/min por correo. |
| `POST` | `/api/auth/change-pending-email` | identidad | Cédula y contraseña de registro | `{ cedula, password, newEmail }` → `{ email, emailSent }`. Cambia el correo pendiente e invalida el enlace anterior. |
| `POST` | `/api/auth/confirm-email` | identidad | token del enlace | `{ token }` → `{ accessToken, participant }` + cookie con el refresh token. |
| `POST` | `/api/auth/login` | identidad | — | `{ email, password }` → `{ accessToken, participant }` + cookie con el refresh token. Máx. 5 intentos/min por correo. |
| `POST` | `/api/auth/refresh` | identidad | cookie `mic-refresh-token` | Sin body: lee el refresh token de la cookie httpOnly. → nuevo `{ accessToken, participant }` + cookie rotada. Relee la cuenta de la base (rechaza si está desactivada). Máx. 20/min por sesión (hash de la cookie). |
| `POST` | `/api/auth/logout` | identidad | — | Borra la cookie del refresh token. `204`. |
| `GET` | `/api/auth/me` | identidad | JWT | Devuelve el participante del token. |
| `PATCH` | `/api/auth/me` | identidad | JWT | Actualiza `onboardingVisto`. |
| `GET` | `/api/admin/participantes` | identidad | JWT + rol `SUPERVISOR` | Lista cuentas de participante. |
| `PATCH` | `/api/admin/participantes/:id/estado` | identidad | JWT + rol `SUPERVISOR` | Activa/desactiva una cuenta. |
| `POST` | `/api/admin/participantes/:id/restablecer-password` | identidad | JWT + rol `SUPERVISOR` | Genera y guarda una contraseña nueva. |
| `DELETE` | `/api/admin/participantes/:id` | identidad | JWT + rol `SUPERVISOR` | Elimina la cuenta. |
| `POST` | `/api/runs` | entrenamiento | JWT | Registra una corrida. |
| `GET` | `/api/runs/me` | entrenamiento | JWT | Corridas del participante autenticado. |
| `GET` | `/api/runs/progreso/:modulo` | entrenamiento | JWT | Gating: progreso del participante en un módulo. |
| `GET` | `/api/runs/resultados` | entrenamiento | JWT + rol `SUPERVISOR` | Todas las corridas, seudonimizadas (JSON, se ve dentro de la app, no se descarga). |
| `GET` | `/api/assessments/questionnaire` | entrenamiento | JWT + rol `PARTICIPANT` | Misma encuesta versionada para ambas fases, sin clave de respuestas. |
| `GET` | `/api/assessments/status` | entrenamiento | JWT + rol `PARTICIPANT` | Obligatoriedad inicial, disponibilidad final y ausencia de medición inicial. |
| `POST` | `/api/assessments` | entrenamiento | JWT + rol `PARTICIPANT` | Valida y registra fase, versión, demografía y 21 respuestas; calcula puntaje en servidor. |
| `GET` | `/api/assessments/results` | entrenamiento | JWT + rol `SUPERVISOR` | Evaluaciones emparejadas por seudónimo y diferencia de puntajes, para exportar CSV en administración. |
| `GET` | `/api/sus/status` | entrenamiento | JWT + rol `PARTICIPANT` | Versión, disponibilidad al terminar los escenarios y estado de entrega de la encuesta SUS. |
| `POST` | `/api/sus` | entrenamiento | JWT + rol `PARTICIPANT` | Valida diez respuestas 1–5, calcula el puntaje SUS estándar y registra una entrega única por versión. |
| `GET` | `/api/sus/results` | entrenamiento | JWT + rol `SUPERVISOR` | Respuestas y puntaje SUS por seudónimo para consulta y exportación administrativa. |
| `GET` | `/api/runs/atestacion` | entrenamiento | JWT | Certificado (§11): `200` con `{ atestacion }` si todos los módulos de `UMBRALES` están aprobados, `409` con `{ faltan }` si no. |
| `POST` | `/api/certificados` | identidad | JWT + rol `PARTICIPANT` | Body `{ atestacion }`. Emite el certificado o lo actualiza si el recorrido incluye todos los módulos certificados y alguno más. → `{ codigo, emitidoAt, modulos, horas, calificacion }`. |
| `GET` | `/api/certificados/me` | identidad | JWT + rol `PARTICIPANT` | Estado propio (`sin-emitir`, `vigente` o `revocado`) y módulos del certificado vigente. |
| `GET` | `/api/certificados/pdf` | identidad | JWT + rol `PARTICIPANT` | Descarga el PDF del certificado propio vigente, incluso al repetir un módulo. |
| `POST` | `/api/certificados/pdf` | identidad | JWT + rol `PARTICIPANT` | Descarga compatible con el flujo anterior. Recibe `{ atestacion }` en el cuerpo para mantener el JWT fuera de los logs de URL. |
| `GET` | `/api/certificados/verificar/:codigo` | identidad | — | Pública, 20/min por IP. → `{ valido, emitidoAt?, horas?, modulos? }`. Nunca el nombre (§7). |
| `PATCH` | `/api/admin/certificados/:id/revocar` | identidad | JWT + rol `ADMIN` (supervisor) | Marca `revocadoAt`. Sin revocación automática por bajar de umbral (§11). |
| `PATCH` | `/api/admin/certificados/:id/restaurar` | identidad | JWT + rol `ADMIN` (supervisor) | Limpia `revocadoAt` y devuelve 204 incluso si ya estaba vigente. Devuelve 404 si no existe. Conserva la emisión y la constancia de envío. |

El registro público acepta direcciones de correo con formato válido, incluidos
dominios propios. Identidad rechaza dominios temporales conocidos y sus
subdominios antes de enviar el enlace de confirmación. La validación usa
[una copia local](../backend/apps/identidad/src/auth/disposable-email-domains.json)
de la lista CC0 de [disposable-email-domains, revisión del 15 de diciembre de 2026](https://github.com/disposable-email-domains/disposable-email-domains/blob/c08bf2d289b45ef756e28f47f25d0b4ebc0dffe4/disposable_email_blocklist.conf).
El backend bloquea además `hiding-post.com` de AdGuard Temp Mail en una lista local separada de la copia externa.
Las altas administrativas de Tester siguen exigiendo `@espe.edu.ec`.

La pantalla «Revisa tu correo» permite corregir la dirección de una cuenta
pendiente usando la cédula y contraseña de registro. El enlace anterior deja
de servir y el nuevo vence dentro de 24 horas, o al vencer la reserva si el
plazo restante es menor. `emailSent` confirma que el proveedor aceptó la
solicitud de envío. La persona confirma el acceso al buzón al abrir el enlace.
Los registros nuevos reservan la cédula y el correo por siete días. Corregir
la dirección o pedir otro enlace conserva el vencimiento de la reserva. Un
registro nuevo puede reclamar datos de una reserva vencida. Las cuentas
confirmadas conservan su flujo y las pendientes históricas sin vencimiento
pueden corregir su correo sin quedar sujetas a la limpieza automática.

Para actualizar la copia, descarga `disposable_email_blocklist.conf` de una
revisión específica de la misma fuente y conviértela a un arreglo JSON con un
dominio por línea. Desde la raíz del repositorio, con el archivo descargado en
el directorio actual:

```bash
node -e 'const fs = require("node:fs"); const domains = fs.readFileSync(process.argv[1], "utf8").trim().split(/\r?\n/); fs.writeFileSync(process.argv[2], JSON.stringify(domains, null, 2) + "\n")' \
  disposable_email_blocklist.conf backend/apps/identidad/src/auth/disposable-email-domains.json
```

Actualiza la fecha y el enlace a la revisión en esta sección. Revisa las altas
y bajas de dominios antes de integrar el cambio y ejecuta las pruebas de
`RegisterDto` desde `backend/`.

### 5.1 Contrato del token

Tres tokens ES256 (ECDSA P-256) con **dos pares de claves**:

| Token | Firma | Verifica |
|---|---|---|
| access, refresh | `identidad` (`IDENTIDAD_JWT_PRIVATE_KEY`) | `identidad` y `entrenamiento` (pública) |
| atestación | `entrenamiento` (`ENTRENAMIENTO_JWT_PRIVATE_KEY`) | `identidad` (pública) |

Cada servicio recibe solo su privada y la pública del otro
(`docker-compose.yml`). Con un secreto compartido, quien comprometiera
`entrenamiento` podía fabricar un access token de supervisor y entrar a
`identidad`; ahora su clave solo firma atestaciones. El algoritmo va fijo al
verificar (`alg: none` o HS256 se rechazan). Las claves se generan con
`scripts/generate-jwt-keys.sh`; rotar el par de `identidad` cierra todas las
sesiones.

Además se distinguen por `typ` — sin esa marca, un refresh token (vida larga)
serviría como access token en cualquier ruta protegida, y viceversa. `JwtAuthGuard` rechaza cualquiera cuyo `typ` no
sea `'access'`; `CertificadosService` rechaza igual cualquiera cuyo `typ` no
sea `'atestacion'`.

```json
// Access token — JWT_EXPIRES_IN, por defecto 15 min. Viaja en cada petición,
// en la cabecera Authorization. Vive en memoria en cada pestaña.
{ "sub": "<uuid>", "seq": 42, "role": "PARTICIPANT", "typ": "access" }

// Refresh token — REFRESH_TOKEN_EXPIRES_IN, por defecto 12 h. Solo lo ve
// `identidad`, únicamente en POST /api/auth/refresh.
{ "sub": "<uuid>", "typ": "refresh" }

// Atestación — 5 min, constante en el código. La firma `entrenamiento`
// (GET /api/runs/atestacion) y la verifica `identidad` (POST /api/certificados*):
// es el único dato que cruza entre los dos servicios sin que se llamen entre
// sí. Reutilizable dentro de sus 5 minutos para emitir o ampliar el certificado
// y para el POST de descarga del flujo anterior.
// `identidad` exige además que `sub` coincida con el del access token de
// quien la presenta.
{ "sub": "<uuid>", "seq": 42, "modulos": ["phishing", "…"], "typ": "atestacion" }
```

`seq` viaja en el access token porque es el único campo del participante que
el análisis necesita, y no lo identifica. Es lo que permite a `entrenamiento`
etiquetar cada corrida sin consultar jamás a `identidad`.

El refresh token deliberadamente **no** lleva `seq` ni `role`: al refrescar,
`identidad` relee el participante de la base para armar el access token
nuevo. Es lo que hace que una cuenta desactivada, o un cambio de rol, se
refleje en como máximo la vida del access token (15 min) en vez de la del
refresh (12 h).

**Al recargar, el frontend recupera la sesión con `POST /api/auth/refresh`**
si corresponde restaurarla y no venció por inactividad. La respuesta trae el
perfil y un token de acceso nuevo. La marca de actividad compartida entre
pestañas se guarda en el navegador sin incluir credenciales.

El token de renovación viaja en una cookie `HttpOnly` (`mic-refresh-token`,
`auth.controller.ts`) que el servidor establece al iniciar sesión, confirmar
el correo o renovar la sesión:

- **`HttpOnly`**: JavaScript no puede leer la cookie directamente.
- **`path: /api/auth/refresh`**: el navegador no la adjunta en ninguna otra
  petición, ni siquiera a `/api/auth/login`.
- **`sameSite: strict`**: el navegador nunca la manda en una petición que no
  haya salido de este mismo sitio — reemplaza al token CSRF sin necesitar uno.
- **`secure`** en producción: solo viaja sobre HTTPS.
- Al fallar el refresh (inválido, vencido, cuenta desactivada) el propio
  `POST /api/auth/refresh` borra la cookie.
- `POST /api/auth/logout` existe solo para esto: el frontend no puede borrar
  una cookie `httpOnly` por su cuenta, así que se lo pide al servidor. Sin
    este paso, cerrar sesión en un equipo compartido no bastaría.

Las cabeceras de proxy de Nginx (`X-Real-IP`, `X-Forwarded-For`) van en
`frontend/proxy-comun.inc` y se incluyen en **cada** `location`: nginx no hereda
`proxy_set_header`, y sin ellas los límites por IP contarían todas las
peticiones como si vinieran del contenedor de nginx.

**Límites de peticiones.** Una sesión presencial pone a 30–40 personas detrás
de la misma IP pública (el NAT de la universidad), así que casi ningún límite
es por IP:

| Qué | Cubo | Dónde |
|---|---|---|
| Rutas con access token | participante (`sub` del token, verificado): 120/min | `ParticipantThrottlerGuard` (`libs/comun`) |
| login, registro, forgot-password, resend-confirmation | correo: 5/min | `emailTracker` en `auth.controller.ts` |
| refresh | sesión (hash de la cookie): 20/min | `auth.controller.ts` |
| confirm-email, reset-password | IP: 30/min (el token de 256 bits no se adivina) | `auth.controller.ts` |
| todo `/api/auth` | IP: 120/min, ráfaga 60 | `limit_req` en `nginx.conf` |
| sin token | IP: 120/min | `ParticipantThrottlerGuard` |

Si hay un reverse proxy delante de `web` (el que termina TLS), nginx toma la IP
real de `X-Forwarded-For` solo cuando la petición llega desde un rango privado
(`set_real_ip_from`). Si ese proxy es un CDN con IPs públicas, hay que agregar
sus rangos.

Cuerpo de `POST /api/runs`:

```json
{
  "scenarioId": "smishing/cambio-numero",
  "version": 1,
  "outcome": "INCORRECTO",
  "score": 0,
  "endingId": "e_pago",
  "durationMs": 84000,
  "startedAt": "2026-08-02T15:04:05.000Z",
  "decisions": [{ "desde": "n1", "hacia": "n2", "eleccion": "…", "at": "…" }]
}
```

Reglas del API que no se relajan:

- **El `participantId` sale siempre del token, nunca del cuerpo.** Un
  participante no puede escribir resultados a nombre de otro.
- `ValidationPipe` global con `whitelist` y `forbidNonWhitelisted`: cualquier
  campo no declarado en el DTO hace fallar la petición. Es lo que garantiza que
  a la tabla del estudio solo entren registros con la forma esperada.
- Un endpoint nuevo que reciba datos **necesita su DTO** con `class-validator`.
  No se aceptan `any` ni cuerpos sin validar.
- Todo endpoint que lea datos de terceros va detrás de `ResearcherGuard`.

---

## 6. Modelo de datos

Cada servicio mantiene su propia base lógica, schema Prisma y rol PostgreSQL.
El modelo objetivo contiene doce tablas de negocio y una tabla de archivo
histórico de exenciones, sin uso en runtime. El diagrama editable está
en [`ThesisDiagrams/06-data-model.puml`](ThesisDiagrams/06-data-model.puml).

> **Estado de transición (16 de noviembre de 2026):** el código de esta rama
> incorpora una fase de expansión y los servicios adaptados, pero la copia de
> datos no se ha ejecutado en ninguna base ni se ha desplegado. Mientras dure
> la transición, también existen las tablas y columnas legado (`Participant`,
> `AssessmentBaselineExemption`, `Assessment.answers` y `SusResponse.answers`).
> No ejecutar la versión nueva contra esas tablas vacías ni aplicar una fase
> de retirada sin respaldo restaurable, diagnóstico, copia y cotejo. La
> retirada solo puede ocurrir después de la ventana coordinada descrita en §8.

### 6.1 Identidad: cuenta y certificado

| Tabla | Atributos y propósito |
|---|---|
| `Account` | `id` (TEXT, PK; conserva el ID previo), `roleId` (FK a `Role`), `passwordHash`, hashes y vencimientos de recuperación/confirmación, `tokenVersion`, `onboardingVistoAt`, `disabledAt`, `createdAt`. Guarda autenticación, sesión y estado de la cuenta, no PII. |
| `AccountProfile` | `accountId` (PK y FK a `Account`, `ON DELETE CASCADE`), `nombre`, `apellido`, `email` cifrados; `emailHash` y `cedulaHash` HMAC opcionales con índice único. Los campos personales se aíslan de credenciales y se descifran solo en identidad. |
| `Role` | `id` (PK) y `code` único, limitado en la aplicación a `PARTICIPANT`, `ADMIN` y `TRAINER`. Es un catálogo, no un sistema configurable de permisos. Una fila de `Role` puede tener muchas cuentas. |
| `StudyParticipant` | `accountId` (PK y FK a `Account`, `ON DELETE CASCADE`) y `seq` (secuencia autogenerada y única). Solo los participantes del estudio tienen fila; `seq` permite producir el seudónimo. |
| `Certificate` | `id` (PK), `participantId` único sin FK a cuenta, `codigo` único, `horas`, `calificacion`, `emitidoAt`, `revocadoAt` y `certificadoEnviadoAt`. Conserva emisión y revocación en la misma entidad. El ID de participante puede quedar huérfano deliberadamente si se elimina la cuenta. |
| `CertificateModule` | (`certificateId`, `module`) PK; `certificateId` FK a `Certificate` con cascada; `position` único por certificado para reconstruir el orden de `modulos`. |

### 6.2 Entrenamiento: datos seudonimizados

| Tabla | Atributos y propósito |
|---|---|
| `ScenarioRun` | `id` (PK), `participantId`, `participantSeq`, `scenarioId`, `version`, `outcome`, `score`, `endingId`, `durationMs`, `decisions` (JSONB), `startedAt`, `finishedAt`. Índices por participante/escenario/fecha de cierre y por escenario. Una fila representa una corrida y no referencia tablas de identidad. |
| `ModuleReset` | `id` (PK), `participantId`, `module`, `createdAt`. Cada fila conserva un reinicio; índice por participante, módulo y fecha descendente. No borra corridas anteriores. |
| `Assessment` | `id` (PK), `participantId`, `participantSeq`, `version`, `phase` (`PRE`/`POST`), `ageRange`, `gender`, `score`, `consentVersion?`, `consentAccepted?`, `submittedAt`. Única por participante, versión y fase. Las respuestas viven en `AssessmentAnswer`. |
| `AssessmentAnswer` | (`assessmentId`, `questionId`) PK; `assessmentId` FK a `Assessment` con cascada; `answer` es la opción ordinal validada. `questionId` es el identificador estable de la pregunta en esa versión. |
| `SusResponse` | `id` (PK), `participantId`, `participantSeq`, `version`, `score`, `submittedAt`. Única por participante y versión; índice por versión y seudónimo. Las respuestas viven en `SusAnswer`. |
| `SusAnswer` | (`susResponseId`, `questionId`) PK; `susResponseId` FK a `SusResponse` con cascada; `answer` es una opción de 1 a 5. |
| `AssessmentBaselineExemptionArchive` | `participantId` (PK) y `participantSeq`. Copia exacta de las exenciones históricas; tabla de archivo sin lectura ni escritura en runtime y sin efecto para el requisito PRE. |

Las únicas relaciones FK son internas a cada base: `Role`–`Account`,
`Account`–`AccountProfile`, `Account`–`StudyParticipant`, `Certificate`–
`CertificateModule`, `Assessment`–`AssessmentAnswer` y `SusResponse`–
`SusAnswer`. **No hay FK entre identidad y entrenamiento.** El `participantId`
de entrenamiento es el mismo identificador opaco estable que identidad asignó;
`participantSeq` también llega en el JWT. Sirve para emparejar resultados, pero
el rol de entrenamiento no puede resolverlo a una persona. Borrar una cuenta
elimina su perfil y fila de estudio, pero no elimina los resultados ni el
certificado.

`ScenarioRun.decisions` permanece JSONB porque las trazas varían por escenario.
Los catálogos de escenarios y preguntas versionadas siguen en código. Los
puntajes históricos se copian sin recalcular. `answers[]` sigue siendo la forma
del contrato HTTP; el backend la mapea a respuestas por pregunta al guardar y
reconstruye el arreglo canónico al leer.

Cambios de esquema: siempre por migración (`pnpm prisma:migrate`), nunca
editando la base a mano. Las migraciones se versionan en el repositorio y cada
contenedor aplica **solo las suyas** al arrancar.

`db-init/01-roles-y-schemas.sh` crea las bases `safeweb_identidad` y
`safeweb_entrenamiento`, sus roles y los schemas `identidad` y `entrenamiento`.
En una instalación nueva, Postgres ejecuta el script al inicializar el volumen.
En un volumen ya inicializado, el entrypoint no vuelve a ejecutarlo: primero se
respalda y luego se invoca manualmente, como se indica en §7. El helper no
migra ni copia datos y se detiene si una base destino ya contiene objetos o
tiene un propietario incompatible. Nunca recrear el volumen para cambiar la
configuración.

**El schema se pasa al driver adapter, no en la URL.** El CLI de Prisma honra
`?schema=`, pero `PrismaPg` no: se queda en `public` y toda consulta falla con
`permission denied for schema public`. Por eso `PrismaService` lo declara como
segundo argumento.

---

## 7. Autenticación y privacidad

El participante se registra con datos familiares porque un código asignado
confunde a un público no técnico. Eso obliga a una separación estricta entre
**los datos que dan acceso** y **los datos que se analizan**.

```
REGISTRO                  identidad                    entrenamiento
nombre, apellido,  ───▶   Account + AccountProfile     ScenarioRun
correo, cédula            PII cifrada + cedulaHash      participantSeq ──▶ resultados
                          StudyParticipant.seq                              P001
                          seq ──────────── JWT ───────▶ scenarioId, outcome…
                                                       (sin datos de identidad,
                                                        sin acceso
                                                        posible a ella)
```

El certificado (§11) es el único caso donde un dato cruza en la otra
dirección: el progreso entra a `identidad`, no un dato personal sale hacia
`entrenamiento`. Viaja firmado por el cliente, dentro de la atestación
(§5.1) —la misma regla que ya rige el JWT—, nunca por una llamada entre
servicios. `identidad` guarda de ese progreso solo el hecho de la aprobación y
qué módulos cubría (§6): ni puntajes ni detalle por escenario.

### 7.1 La cédula

Se pide **para garantizar una cuenta por persona**, y por nada más. El correo ya
era único, pero nada impide que alguien se registre dos veces con dos correos, y
dos cuentas de la misma persona parten sus corridas en el análisis.

Cómo se trata:

1. **Se valida con el algoritmo módulo 10** del Registro Civil. Eso detecta
   cédulas *inventadas*; **no prueba identidad** —una cédula ajena pero válida
   pasa— y no pretende hacerlo. Es todo lo que se puede comprobar sin consultar
   al Registro Civil, y alcanza para el objetivo declarado.
2. **Nunca se guarda.** De ella solo queda `HMAC-SHA256(cédula,
   CEDULA_PEPPER)`. El valor en claro vive lo que dura la petición.
3. **HMAC y no un hash simple**, porque el espacio de cédulas son 10 dígitos y
   un SHA-256 sin secreto se invierte por fuerza bruta en segundos. El pepper es
   lo que lo hace irreversible.
4. **HMAC y no bcrypt**, porque para servir de índice único tiene que ser
   determinista: no es una contraseña que se verifica, es una llave que se
   compara.
5. **Cédula repetida y correo repetido dan el mismo error y el mismo tiempo de
   respuesta.** Distinguirlos permitiría averiguar si una persona concreta
   participó en el estudio.

Reglas que **no se negocian**:

1. **Los resultados nunca incluyen datos de identidad.** Ya no es una regla de
   disciplina: el servicio que sirve `GET /api/runs/resultados` vive en otro
   schema, con otro rol de Postgres, y no tiene ninguna tabla con datos
   personales ni permiso para alcanzarlos. Hay una prueba unitaria, una e2e y
   un paso de CI que lo verifican contra la base real. Es esta separación
   estructural —no un borrado posterior— la que separa el dato de análisis
   de nombre, correo y cédula. Las evaluaciones incorporan rango de edad y
   género para el estudio; siguen siendo datos seudonimizados, no datos
   anónimos por el solo hecho de sustituir el nombre.
2. **El seudónimo se deriva de `seq`, no se guarda.** El participante nunca lo
   ve; es solo la llave con la que el supervisor cruza estos resultados con
   las respuestas del pre-test y post-test.
3. **Contraseñas con bcrypt** (factor 12). Nunca en texto plano ni en logs.
4. **Login y registro con límite de 5/min por correo** (y un techo por IP en nginx, ver §5.1). El login responde el mismo
   error para correo inexistente y contraseña incorrecta, y compara siempre
   contra un hash señuelo, para no revelar quién está registrado.
5. **Access token de expiración corta** (15 min por defecto) y sin datos
   personales en el payload: solo el id, el seudónimo, el rol y `typ`. El
   refresh token (12 h) solo lleva el id, y `identidad` relee rol y estado de
   la cuenta en la base cada vez que se usa (§5.1) — así el estudio puede
   durar varias horas sin pedir login de nuevo, sin alargar la ventana en la
   que un access token robado sigue sirviendo.
6. **HTTPS obligatorio en producción.** El servidor propio debe terminar TLS
   delante de Nginx (Let's Encrypt). Un registro sobre HTTP no es aceptable.
7. **`CEDULA_PEPPER` solo lo recibe `identidad`.** `entrenamiento` no lo tiene y
   no lo necesita: es el único servicio que llega a ver una cédula.

El consentimiento informado debe decir explícitamente:

- que se recogen **nombre, apellido, correo y cédula** para dar acceso;
- que **la cédula no se almacena**: se guarda solo un código derivado del que no
  se puede reconstruir, y su único fin es evitar registros duplicados;
- que los datos usados para el análisis se tratan de forma **seudonimizada**
  (el seudónimo `P001`, nunca nombre, correo ni cédula).
- que las evaluaciones recogen rango de edad, género y 21 respuestas para
  comparar el reconocimiento de amenazas, incluidas en la aceptación de la
  política de datos y los términos durante el registro;
- que el equipo puede exportar en CSV esos datos y los puntajes con seudónimo,
  sin datos de identidad, y que las publicaciones presentan datos agregados.

Por autorización expresa del usuario el 2026-12-22, el panel de administración
muestra `Account.createdAt` junto al nombre y correo en la tabla de
Participantes, con día, mes y año en `America/Guayaquil`. Esta fecha permite
relacionar el orden de registro con los seudónimos del estudio; el usuario
autorizó expresamente esta presentación. El seudónimo sigue ausente de las
respuestas de cuentas y la fecha no se incorpora a resultados ni a sus
exportaciones.

### 7.2 Evaluación inicial y final

La evaluación inicial requiere cuenta confirmada y sesión autenticada. Se
responde **antes de la bienvenida**, porque esta ya presenta pautas de
prevención, y antes de iniciar escenarios. El bloqueo se verifica también
en el servidor al registrar corridas; no depende solo de la navegación.

La evaluación final se habilita al terminar los 52 escenarios de los siete
módulos, **sin exigir aprobación**. Usa las mismas 21 preguntas y versión
que la inicial. Ambas entregas son únicas por fase y versión. Esto no cambia
los umbrales ni los requisitos del certificado.

La versión 2 conserva el orden fijo en ambas fases y asigna tres preguntas a
cada módulo. Los bloques son phishing (1–3), smishing (4–6), vishing (7–9),
suplantación de identidad (10–12), estafa electrónica (13–15), riesgo físico
(16–18) y asistentes de IA (19–21). Las evaluaciones ya registradas conservan la
versión de su cuestionario. El análisis y el CSV identifican la versión de
cada par y calculan diferencias solo entre entregas de la misma versión.

Quienes tenían corridas antes de incorporar la encuesta conservan su avance.
Pueden responder la final, pero quedan identificados como **sin medición
inicial** y excluidos de la comparación individual pre/post. La exención se
determina con la instantánea de migración, no con la presencia de cualquier
corrida nueva.

El análisis y la exportación administrativa usan el mismo seudónimo derivado
de `participantSeq` para emparejar ambas fases. El CSV incluye rango de edad,
género, respuestas y puntajes de cada fase; calcula la diferencia final menos
inicial solo si existen ambas. Una evaluación final pendiente o una medición
inicial inexistente se distinguen de un puntaje cero. No se exportan
`participantId`, nombres, correos, cédulas, fechas de alta ni orden de registro
de cuentas. `entrenamiento` no consulta `identidad` para obtener ninguno de
estos datos.

### 7.3 Encuesta de usabilidad SUS

La encuesta SUS versión 1 se habilita cuando existe al menos una corrida de
cada uno de los 52 escenarios publicados. La disponibilidad depende del
recorrido, no de la aprobación de módulos ni de completar la evaluación final.
Se permite una entrega por participante y versión. El servidor valida las diez
respuestas enteras entre 1 y 5 y calcula el puntaje SUS: resta 1 a las
respuestas impares, resta cada respuesta par de 5, suma las contribuciones y
multiplica por 2,5. El estado y la versión se consultan en `/api/sus/status`;
el cliente almacena las afirmaciones versionadas junto al formulario.

Los resultados administrativos contienen únicamente seudónimo, versión,
respuestas y puntaje. El participante se obtiene del JWT y el puntaje se
calcula en `entrenamiento`; el cuerpo no puede elegir otra identidad ni enviar
su propio puntaje.

---

## 8. Despliegue

Servidor propio, con Docker Compose. Cuatro servicios: `db`, `identidad`,
`entrenamiento` y `web`.

```bash
cp .env.example .env          # contraseñas de los dos roles
scripts/generate-jwt-keys.sh >> .env   # claves de los JWT
docker compose up -d --build
docker compose exec identidad node prisma/seed.mts --email tu.correo@espe.edu.ec
```

El `seed` solo crea la cuenta de supervisor e imprime su contraseña una vez.
Los participantes se registran solos desde la plataforma.

La normalización se organiza desde `backend/prisma/start-normalized.mts` por
servicio: primero aplica las migraciones expansivas, luego valida y copia filas
con el migrador idempotente, y solo ejecuta el retiro legacy cuando la copia y
las guardas de PRE son seguras. El runtime no consulta las tablas de archivo.
Un reinicio después del corte detecta la migración final aplicada y omite el
backfill que lee tablas legacy. Antes de desplegar esta versión:

1. Verificar una copia restaurable de las dos bases y ejecutar ambos
   migradores sin `--apply` para obtener su diagnóstico sin PII.
2. Poner el gateway en mantenimiento, detener los dos servicios y todo otro
   escritor; tomar un respaldo final coherente.
3. Arrancar Compose: cada servicio aplica sus propias migraciones expansivas y
   ejecuta diagnóstico, copia y corte usando solo su URL y rol. No existe una
   transacción distribuida entre bases.
4. Cotejar conteos, IDs, secuencias, hashes, fechas, certificados, orden de
   módulos y respuestas. Una exención legacy solo permite validar el mismo
   participante histórico durante el corte y se conserva en
   `AssessmentBaselineExemptionArchive`; no se convierte en respuesta ni se
   consulta en runtime. Un faltante PRE sin exención coincidente deja las
   estructuras legacy intactas y permite iniciar el servicio con el esquema
   expandido.
5. Arrancar las imágenes nuevas todavía en mantenimiento, comprobar login de
   cuentas anteriores y flujos de estudio/certificado, y solo entonces abrir
   tráfico. Mantener respaldo y estructuras legado disponibles para recuperar
   antes de aceptar escrituras nuevas.

Si Prisma ya registró una migración final fallida, el arranque se detiene y no
la marca como revertida. Verificar primero el respaldo, la reversión
transaccional y las tablas; luego seguir el procedimiento explícito en
[`DB-CUTOVER.md`](DB-CUTOVER.md). Después del corte hay doce tablas de negocio
y una tabla de archivo. No levantar
`docker-compose.yml` y `docker-compose.db.yml` simultáneamente: comparten
`pgdata`.

Para el ajuste que elimina la casilla adicional de la encuesta, aplicar
`20261014100000_assessment_optional_consent` y desplegar el backend compatible
antes del frontend que omite esos campos. La migración conserva constancias
históricas y el CHECK que rechaza `consentAccepted = false`.

Los dos servicios de aplicación salen de **una sola imagen**: comparten
dependencias y `libs/comun`, así que construirlas por separado duplicaría el
`pnpm install` sin ganar nada. El `ARG APP` decide qué URL, configuración de
migraciones y `main.js` usa cada contenedor.

Configuración de seguridad de los contenedores (OWASP Docker Security Cheat
Sheet), ya aplicada en `docker-compose.yml` y en los `Dockerfile`:

- ningún contenedor privilegiado; `no-new-privileges` en los cuatro;
- `cap_drop: ALL` en `identidad`, `entrenamiento` y `web`;
- los servicios corren como usuario `node`, el frontend sobre la imagen no
  privilegiada de Nginx (puerto 8080);
- límites de memoria por servicio;
- solo `web` publica puertos al host;
- una base y un rol de Postgres por servicio; cada rol solo tiene `CONNECT` a su
  base. Ningún servicio recibe la URL del otro.

Pendiente al desplegar de verdad: **TLS delante de `web`** (reverse proxy con
Let's Encrypt).

### Respaldos

`scripts/backup-db.sh` genera dos archivos independientes: uno con prefijo
`safe-web-identidad-` para la base y schema de Identidad y otro con prefijo
`safe-web-entrenamiento-` para Entrenamiento. Sin argumentos respalda las dos
bases de servicio actuales. `--source` respalda por separado los mismos schemas de la
base compartida antigua, con prefijos `safe-web-source-identidad-` y
`safe-web-source-entrenamiento-`, antes de crear o importar los destinos. Se
programa con cron para el modo normal:

```bash
0 3 * * * BACKUP_REMOTE=cifrado:safe-web /ruta/safe-web/scripts/backup-db.sh >> /var/log/safe-web-backup.log 2>&1
```

- **Nunca se copia el volumen `pgdata` en caliente**: sale corrupto. Siempre
  `pg_dump`.
- **Los archivos de la base antigua no se reemplazan ni se eliminan** al crear
  los nuevos respaldos. La retención de 14 días solo limpia los dumps regulares
  de servicio; los prefijos `safe-web-source-` y los dumps combinados anteriores
  quedan preservados. `BACKUP_REMOTE`, cuando se configura, copia ambos dumps.
- **Un par de dumps no es un snapshot atómico entre bases.** Para migrar o
  recuperar ambas bases con una instantánea coherente, detener `identidad` y
  `entrenamiento` antes de capturar los dos archivos y mantenerlos detenidos
  hasta terminar importación y validación.
- **Las claves van aparte.** Sin `PII_ENCRYPTION_KEY`, `EMAIL_PEPPER` y
  `CEDULA_PEPPER` el dump no sirve (nombres y correos ilegibles, ninguna
  cédula vuelve a coincidir). Se guardan en un gestor de contraseñas, nunca
  junto al dump.
- **Prueba mensual**: ejecutar `scripts/verify-backup.sh identidad "$IDENTIDAD_DUMP"`
  y `scripts/verify-backup.sh entrenamiento "$ENTRENAMIENTO_DUMP"` para
  verificar cada archivo. Cada ejecución restaura solo una base en un
  PostgreSQL desechable sobre `tmpfs`, con credenciales de prueba, y consulta
  las tablas de ese servicio. No usa el Compose ni el volumen real.

#### Preparar el volumen actual para las dos bases

La instancia de EC2 conserva el mismo contenedor PostgreSQL y el mismo volumen
`pgdata`. El entrypoint no ejecuta `db-init` sobre ese volumen ya inicializado.
Actualizar el checkout y las variables de nombres/roles, pero mantener
`POSTGRES_DB` con el nombre de la base antigua durante la preparación. Detener
ambos servicios para que los dos archivos compartan el mismo corte de
escrituras; crear y verificar los dumps del origen antes de tocar los destinos:

```bash
docker compose stop identidad entrenamiento
docker compose up -d db
scripts/backup-db.sh --source
```

Si alguno falla, no continuar ni borrar el dump anterior. En la misma sesión
de shell, seleccionar el par más reciente con la misma marca de tiempo y
verificar ambos archivos:

```bash
BACKUP_DIR=/var/backups/safe-web
IDENTIDAD_DUMP=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'safe-web-source-identidad-*.dump' -printf '%T@ %p\n' | sort -nr | head -n 1 | cut -d ' ' -f 2-)
test -n "$IDENTIDAD_DUMP"
marca=${IDENTIDAD_DUMP##*safe-web-source-identidad-}
ENTRENAMIENTO_DUMP="$BACKUP_DIR/safe-web-source-entrenamiento-$marca"
test -r "$ENTRENAMIENTO_DUMP"
scripts/verify-backup.sh identidad "$IDENTIDAD_DUMP"
scripts/verify-backup.sh entrenamiento "$ENTRENAMIENTO_DUMP"
```

Con ambos respaldos verificados, ejecutar el helper; crea solo destinos
ausentes y aplica permisos, sin copiar, migrar ni borrar datos:

```bash
docker compose exec -T db sh /docker-entrypoint-initdb.d/01-roles-y-schemas.sh
```

Restaurar cada dump solo en su base destino vacía. `--clean` afecta los objetos
del destino que contiene el dump; nunca se ejecuta sobre la base antigua:

```bash
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$IDENTIDAD_DB_NAME" --clean --if-exists --exit-on-error' < "$IDENTIDAD_DUMP"
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$ENTRENAMIENTO_DB_NAME" --clean --if-exists --exit-on-error' < "$ENTRENAMIENTO_DUMP"
```

Los comandos operativos corren como administrador dentro del contenedor. No
entregar ambas URLs a ningún servicio. Antes del arranque, comparar conteos de
tablas, filas de `_prisma_migrations`, propietarios de schemas y permisos.
Después de validar los dos destinos, reactivar los servicios y confirmar que
estén saludables:

```bash
docker compose up -d identidad entrenamiento
docker compose ps
```

Mantener intactos los dumps y la base antigua durante el período de reversión.

Si la validación falla antes de aceptar escrituras nuevas en los destinos, se
puede volver a la versión anterior y reotorgar `CONNECT` a los roles en la base
origen; conservar los destinos para investigar. Después de que los servicios
escriban en las bases nuevas, no cambiar a la base antigua sin reconciliar esos
cambios. La transferencia es un corte operativo; no se ejecuta desde este
runbook de implementación local.

En desarrollo local, `docker-compose.db.yml` crea además dos bases sombra
preasignadas, propiedad de cada rol. `migrate dev` las usa sin otorgar
`CREATEDB` a los roles de servicio. El Compose de despliegue no crea sombras;
`migrate deploy` no las necesita.

#### Restaurar en un servidor nuevo o volumen perdido

```bash
docker compose up -d db                   # volumen nuevo: db-init crea las dos bases
# restaurar cada respaldo en su base según el procedimiento de PGDB-2
docker compose up -d                      # migrate deploy ve las migraciones ya aplicadas
```

### CI

`.github/workflows/ci.yml` corre en cada push y PR a `main`: build y lint del
frontend, build y pruebas del backend, y construcción de las imágenes Docker.
Detectar un fallo de empaquetado en CI evita descubrirlo en el servidor durante
una sesión de pruebas con usuarios.

Dos pasos que existen por la arquitectura de microservicios y no deben quitarse:

- **Los roles y bases se crean con `db-init/01-roles-y-schemas.sh`**, el mismo
  script que corre en producción, no una copia. Si los permisos se aflojan ahí,
  las pruebas dejan de reflejarlo.
- **Un paso comprueba que el rol `entrenamiento` no puede conectarse a la base
  `identidad`.** Es la verificación directa del aislamiento contra PostgreSQL.

### Pruebas de carga

`tests/carga/nominal.js` es el smoke de CI (1 petición/s). La prueba de
capacidad es `tests/carga/aula.js`: cada usuario virtual es una persona con su
propia cuenta que entra, abre una sección, juega un escenario (pausa de
20–60 s), registra la corrida y a veces revisa su recorrido. Todo sale de una
IP, como un aula tras el NAT de la universidad.

| Perfil | Forma | Pregunta |
|---|---|---|
| `smoke` | 1 VU, 1 min | ¿Funciona? |
| `spike` | 40 VUs entran en 10 s, 3 min | ¿Aguanta el inicio de una clase? |
| `carga` | 50 VUs sostenidos 10 min | ¿p95 < 750 ms en uso normal? |
| `estres` | +10 VUs cada 2 min hasta `MAX_VUS` | ¿Dónde se rompe? (sin umbrales: el quiebre es el dato) |
| `soak` | 30 VUs, 1 h | ¿Hay fugas de memoria? |

En el entorno de pruebas, nunca en producción:

```bash
CONFIRMO_ENTORNO_DE_PRUEBA=si python3 tests/carga/seed_accounts.py --count 100
k6 run -e BASE_URL=https://pruebas… -e PROFILE=spike -e ACCOUNTS=100 tests/carga/aula.js
```

`seed_accounts.py` registra por el API y confirma en la base solo las cuentas
de esa corrida. Con una `RESEND_API_KEY` real mandaría un correo por cuenta:
en pruebas va una de mentira. El workflow `stress.yml` corre el perfil elegido
contra `LOAD_TEST_URL`. Mientras corre, `docker stats` muestra qué contenedor
se satura.

Medición de referencia (26-09-2026, stack completo en Docker sobre la máquina
de desarrollo, no el servidor; repetirla allí antes de citarla):

| Prueba | bcryptjs | bcrypt nativo |
|---|---|---|
| `spike` 40 VUs: error / p95 / p95 login | 0 % / 218 ms / 228 ms | 0 % / 174 ms / 208 ms |
| `spike`: CPU máx. de `identidad` | 86 % | 46 % |
| 120 logins simultáneos (40 × 3): p95 | 8,88 s | 2,26 s |

`identidad` es el cuello de botella (hash de contraseñas); `entrenamiento`,
`db` y `web` no pasaron del 8 % de CPU. `bcrypt` nativo hashea en el threadpool
de libuv (4 hilos) en vez del hilo principal, y lee los hashes que dejó
`bcryptjs` sin migrar nada.

---

## 9. Comandos

```bash
# Frontend
cd frontend && pnpm install && pnpm dev      # http://localhost:5173
pnpm build && pnpm lint

# Backend (los dos servicios comparten instalación)
cd backend && pnpm install
pnpm prisma:migrate                          # migra los DOS schemas
pnpm start:identidad                         # http://localhost:3001/api
pnpm start:entrenamiento                     # http://localhost:3002/api
pnpm build && pnpm lint:ci
pnpm test && pnpm test:e2e
pnpm seed -- --email tu.correo@espe.edu.ec   # cuenta de supervisor

# Todo junto
docker compose up -d --build
```

Los scripts de `prisma/` corren con el soporte nativo de TypeScript de Node 24,
no con ts-node: así funcionan dentro del contenedor de producción, donde las
dependencias de desarrollo no están. La extensión `.mts` los marca como ESM (el
resto del backend compila a CommonJS).

En desarrollo, `vite dev` hace de gateway igual que Nginx en producción: su
`server.proxy` enruta `/api/auth` a `localhost:3001` y `/api/runs` a
`localhost:3002`. Por eso `VITE_API_URL` se queda en su valor por defecto
(`/api`) y **no hace falta CORS**: el frontend nunca sabe en qué puerto vive
cada servicio, que es justo lo que el gateway existe para evitar.

---

## 10. Reglas para agentes de IA

Antes de escribir código en este repositorio:

**Hacer**

- Leer este documento y el diseño de escenarios antes de tocar `secciones/`.
- Agregar escenarios por el catálogo (§4). Nunca agregando rutas a mano.
- Registrar resultados solo por `useStoryEngine` o `useScenarioRun`.
- Escribir DTO con `class-validator` para todo endpoint que reciba datos.
- Tipar de verdad: el frontend está en TypeScript `strict`. Nada de `any`.
- Correr `pnpm lint && pnpm build` en el proyecto tocado, y `pnpm test` si fue
  el backend, antes de dar el trabajo por terminado.
- Seguir las reglas de idioma de [`AGENTS.md`](../AGENTS.md): identificadores
  nuevos en inglés; interfaz, comentarios y pruebas en español.
- **Comentar poco y concreto.** Un comentario explica *por qué*, nunca *qué*. Si
  el código ya lo dice, sobra. Si describe una trampa (un orden que importa, una
  decisión de seguridad, un comportamiento raro de una librería), se queda —
  corto.
- Usar los tokens de `docs/DESIGN.md` mediante clases de Tailwind; cubren el
  tema claro y el oscuro.

**No hacer**

- No dejar que un dato personal llegue a la exportación de resultados. Es la
  regla que sostiene el diseño ético del estudio (§7).
- No pedir datos personales que no sean **nombre, apellido, correo y cédula**.
  Nada de dirección, fecha de nacimiento ni teléfono.
- No guardar la cédula en claro, nunca, en ningún sitio: base, log, respuesta o
  archivo temporal. Solo existe su HMAC (§7.1).
- No llamar a `fetch` fuera de `src/lib/api.ts`.
- No leer el `participantId` del cuerpo de una petición.
- No cambiar el `id` de un escenario ya publicado; para un cambio de guion, subir
  `version`.
- No agregar dependencias nuevas si la biblioteca estándar, una dependencia ya
  instalada o unas pocas líneas resuelven el caso.
- No mezclar gestores de paquetes: pnpm en ambos proyectos.
- No añadir estado global ni capas de abstracción «por si acaso». La aplicación
  no las necesita hoy.

---

## 11. Decisiones cerradas

| Tema | Decisión | Por qué |
|---|---|---|
| Framework frontend | React + Vite + TypeScript `strict` | Los tipos atrapan errores de contrato entre el frontend y el API antes de ejecutar; en un instrumento de investigación un dato mal formado es un dato perdido. |
| Acceso | Registro con nombre, apellido, correo y cédula | Un código asignado confunde al público no técnico. La cédula da una cuenta por persona sin almacenarse (§7.1), y la separación de §7 mantiene los datos de identidad fuera del análisis. |
| Estado global | Context API | Solo hay un estado compartido (la sesión). Redux sería sobreingeniería. |
| Backend | Dos microservicios cortados por sensibilidad del dato | Hace que la regla de privacidad del estudio deje de depender de la disciplina al escribir consultas y pase a ser una imposibilidad técnica (§2.1). |
| Comunicación entre servicios | Ninguna: todo lo que necesitan viaja en el JWT | Evita acoplamiento en tiempo de ejecución y una cadena de fallos donde un servicio caído tumba al otro. |
| Firma de los JWT | ES256, un par de claves por servicio | Con un secreto compartido, un servicio comprometido podía emitir sesiones del otro (§5.1). |
| Base de datos | Un Postgres, dos bases lógicas, un schema y un rol por servicio | Dos contenedores complicarían la operación presencial; dos bases lógicas refuerzan el aislamiento sin duplicar el servicio. |
| Contenido de escenarios | En el repositorio, no en la base | No es dato del estudio ni varía por usuario. |
| Pre/post-test | Dentro de la plataforma, en entrenamiento | Permite exigir medición inicial antes de enseñar y emparejar ambas fases con el mismo seudónimo sin consultar identidad. |
| Analítica dentro de la app | Fuera de alcance | El análisis se hace sobre los resultados que el supervisor consulta en `/api/runs/resultados`. |
| Multi-idioma | Fuera de alcance | El estudio es en Ecuador, en español. |
| Certificado | Atestación firmada por el cliente, sin servicio propio | Un tercer microservicio (`certificados` :3003) que llamara a `entrenamiento` violaría §2. La atestación es la misma regla que ya rige el JWT: lo que cruza entre servicios, viaja por el cliente. |
| Vigencia del certificado | Revocación y restauración manuales a cargo del supervisor | Repetir un módulo conserva el PDF vigente con su fecha, nota y código. La revocación bloquea la descarga, la actualización y el envío. Restaurar habilita la descarga y la verificación de la misma emisión. |
| Entrega del certificado | Descarga en la app y envío por correo | La primera emisión y las ampliaciones requieren atestación. `identidad` regenera el PDF de un certificado vigente usando la sesión para identificar al titular. |

---

## 12. Estado actual

Implementado: el corte en dos microservicios con un rol de Postgres por
servicio, registro y login por correo, seudonimización, registro y consulta de
resultados sin datos personales, gestión de cuentas por el supervisor
(`/api/admin/participantes`), access + refresh token (`/api/auth/refresh`,
§5.1), sistema de diseño en Tailwind (marca verde `#006837`), contenerización y
CI. Registro con nombre, apellido, correo y cédula validada por módulo 10 y
guardada solo como HMAC.

**Catálogo:** 48 escenarios activos, ocho por cada una de las seis secciones
(phishing, smishing, vishing, suplantación, estafa electrónica, riesgo
físico). Cinco secciones siguen el diseño pedagógico de 6 fraude / 2
legítimos; `riesgo físico` está en 4/4 mientras esa sección se rediseña, sin
que eso afecte el gating (que solo cuenta CORRECTO/total, no la proporción).
Los escenarios de las cinco primeras secciones van ordenados por `dificultad`
ascendente dentro de cada una; los de `riesgo físico` no, todavía. Gating 6/8
(`GET /api/runs/progreso/:modulo`, último intento manda, y **exige haber
jugado los 8**, no solo llegar al umbral — `TOTALES` en `progreso.ts`)
reflejado en Dashboard y Seccion, con desbloqueo secuencial dentro del
módulo. `UMBRALES` y `TOTALES` (`progreso.ts`) ya declaran las seis
secciones.

**Gamificación** (spec `2026-09-03-gamificacion-y-certificado-design.md`):
pantalla `/recorrido` con el historial propio (`GET /api/runs/me`), estrellas
de dificultad en `Seccion.tsx`, y resumen de módulo con los cuatro
discriminadores del diseño pedagógico, en un modal que se abre por elección
—no un bloque fijo en cada visita a una sección ya aprobada. El puntaje por
escenario se probó visible en el debrief y se quitó: casi siempre repetía el
resultado (0/50/100) y generaba la pregunta de para qué servía sin aportar
nada; se sigue guardando para el análisis del supervisor.

**Certificado:** de 4 horas, emitido cuando se aprueban las seis secciones
que declara `UMBRALES` —riesgo físico incluido. Se canjea con una atestación
firmada por `entrenamiento` (`GET /api/runs/atestacion`) que `identidad`
verifica y convierte en PDF (`pdfkit`, sin persistir), con código verificable
en `/verificar/:codigo` sin exponer el nombre, y revocación manual por un
supervisor (`PATCH /api/admin/certificados/:id/revocar`). Sin envío por
correo ni verificación de correo al registrarse — la descarga en la
aplicación es toda la entrega.

Pantalla de bienvenida con el flag `onboardingVisto` persistido
(`PATCH /api/auth/me`) y accesible siempre desde el ícono ⓘ.

Pendiente:

1. Terminación TLS en el servidor propio y respaldo del volumen de la base.
2. Insignias por discriminador y repetición espaciada de escenarios fallados
   (diferidas en el spec de gamificación, §3.2).
3. El rediseño de `riesgo físico` (hoy en 4 fraude / 4 legítimos) y el orden
   por dificultad de sus 8 escenarios, para igualar al resto del catálogo.
