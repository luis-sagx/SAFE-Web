import { isInactivityExpired } from '../hooks/useInactivityLogout'

// Único punto de contacto con el backend: ningún componente llama a fetch.
const BASE_URL = import.meta.env.VITE_API_URL ?? '/api'

const LEGACY_TOKEN_KEY = 'mic-access-token'
// Señal entre pestañas. El servidor nunca recibe esta marca.
export const SESSION_MARKER_KEY = 'mic-session-state'
let accessToken: { value: string; marker: string | null; participantId?: string } | null = null

export function getSessionMarker(): string | null {
  return localStorage.getItem(SESSION_MARKER_KEY)
}

export function canRestoreSession(): boolean {
  const marker = getSessionMarker()
  return Boolean(marker?.startsWith('active:') || (marker === null && localStorage.getItem(LEGACY_TOKEN_KEY)))
}

export function migrateLegacySession(): void {
  if (localStorage.getItem(LEGACY_TOKEN_KEY) === null) return
  if (getSessionMarker() === null) changeSessionMarker('active')
  localStorage.removeItem(LEGACY_TOKEN_KEY)
}

function changeSessionMarker(state: 'active' | 'closed'): void {
  const nonce = crypto.getRandomValues(new Uint32Array(4)).join('-')
  localStorage.setItem(SESSION_MARKER_KEY, `${state}:${nonce}`)
}

export function rememberSession(session: Session): void {
  changeSessionMarker('active')
  setToken(session.accessToken, session.participant.id)
}

export function forgetSession(): void {
  setToken(null)
  changeSessionMarker('closed')
  localStorage.removeItem(LEGACY_TOKEN_KEY)
}

export interface Participant {
  id: string
  nombre: string | null
  apellido: string | null
  email: string | null
  role: 'PARTICIPANT' | 'ADMIN' | 'TRAINER'
  /** Si ya vio la pantalla de bienvenida y no pidió que volviera a aparecer. */
  onboardingVisto: boolean
}

export interface Session {
  accessToken: string
  participant: Participant
}

export type RunOutcome = 'CORRECTO' | 'PARCIAL' | 'INCORRECTO'

export interface RunPayload {
  scenarioId: string
  version: number
  outcome: RunOutcome
  score: number
  endingId: string
  durationMs: number
  startedAt: string
  decisions: unknown[]
}

export interface RunSummary {
  id: string
  scenarioId: string
  version: number
  outcome: RunOutcome
  score: number
  endingId: string
  durationMs: number
  finishedAt: string
}

export interface ScenarioProgress {
  id: string
  /** Solo aparece si el participante ya lo intentó al menos una vez. */
  ultimoOutcome?: RunOutcome
}

export interface Progress {
  modulo: string
  escenarios: ScenarioProgress[]
  aprobados: number
  /** Umbral que exige el servidor. El total de escenarios no viaja aquí: lo
   *  da el catálogo, que es el único lugar donde existen de verdad. */
  requeridos: number
  aprobado: boolean
  ronda?: number
  rondaEnCurso?: {
    jugados: number
    escenarios: ScenarioProgress[]
  } | null
}

export interface Credentials {
  nombre: string
  apellido: string
  email: string
  /// El backend guarda su HMAC y descarta el valor:
  /// la cédula en claro no existe en la base ni vuelve en ninguna respuesta.
  cedula: string
  password: string
  /// Uno de `DEPARTMENTS`; se usa en el análisis junto al seudónimo, nunca junto al nombre.
  department: string
}

export interface PendingRegistration {
  email: string
  emailSent: boolean
}

interface PendingEmailChange {
  cedula: string
  password: string
  newEmail: string
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function getToken(): string | null {
  return accessToken?.marker === getSessionMarker() ? accessToken.value : null
}

export function setToken(token: string | null, participantId?: string): void {
  accessToken = token ? { value: token, marker: getSessionMarker(), participantId } : null
}

interface RequestOptions {
  method?: string
  body?: unknown
  auth?: boolean
}

function requestHeaders(body: unknown, token: string | null): Record<string, string> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

async function throwResponseError(response: Response): Promise<never> {
  const detail = (await response.json().catch(() => null)) as {
    message?: string | string[]
  } | null
  const message = Array.isArray(detail?.message) ? detail.message[0] : detail?.message

  if (response.status >= 500 || message === 'Internal server error') {
    throw new ApiError(
      'No pudimos completar la solicitud. Inténtalo de nuevo en unos minutos.',
      response.status,
    )
  }

  throw new ApiError(message ?? 'No se pudo conectar con el servidor.', response.status)
}

let cookieOperation: Promise<unknown> | undefined

// El navegador aplica Set-Cookie antes de que podamos descartar la respuesta.
// Ordenamos las operaciones también entre pestañas cuando hay Web Locks.
export function withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('mic-auth-cookie', operation)
  const result = cookieOperation ? cookieOperation.then(operation, operation) : operation()
  cookieOperation = result
  const finish = () => {
    if (cookieOperation === result) cookieOperation = undefined
  }
  void result.then(finish, finish)
  return result
}

let refreshInProgress: { marker: string | null; promise: Promise<Session | null> } | undefined

export function restoreSession(): Promise<Session | null> {
  const marker = getSessionMarker()
  if (!canRestoreSession() && !getToken()) return Promise.resolve(null)
  if (refreshInProgress?.marker === marker) return refreshInProgress.promise
  const participantId = accessToken?.marker === marker ? accessToken.participantId : undefined

  const promise = withSessionLock(async () => {
    if (getSessionMarker() !== marker || isInactivityExpired()) return null
    const session = await request<Session>('/auth/refresh', { method: 'POST', auth: false })
    if (getSessionMarker() !== marker || isInactivityExpired()) return null
    if (participantId && session.participant.id !== participantId) return null
    setToken(session.accessToken, session.participant.id)
    return session
  })
  refreshInProgress = { marker, promise }
  const finish = () => {
    if (refreshInProgress?.promise === promise) refreshInProgress = undefined
  }
  void promise.then(finish, finish)
  return promise
}

async function refreshAfterUnauthorized(marker: string | null, token: string | null): Promise<boolean> {
  if (!token || marker !== getSessionMarker() || isInactivityExpired()) return false
  const current = getToken()
  if (current && current !== token) return true
  try {
    return Boolean(await restoreSession()) && marker === getSessionMarker() && !isInactivityExpired()
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return false
    throw error
  }
}

function discardRejectedToken(marker: string | null, token: string | null): void {
  if (marker === getSessionMarker() && token === getToken()) setToken(null)
}

// POST /auth/logout borra la cookie httpOnly del refresh token en el servidor:
// JS no puede leerla ni borrarla, y sin esto quedaría viva para el siguiente usuario.
export function logout(): Promise<null> {
  const marker = getSessionMarker()
  return withSessionLock(async () => {
    if (getSessionMarker() !== marker) return null
    return request<null>('/auth/logout', { method: 'POST', auth: false })
  })
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
  retried = false,
): Promise<T> {
  const { method = 'GET', body, auth = true } = options
  const marker = auth ? getSessionMarker() : null
  const token = auth ? getToken() : null

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: requestHeaders(body, token),
    // Sin esto el navegador no manda (ni guarda) la cookie httpOnly del
    // refresh token en /auth/refresh. Mismo origen siempre (gateway único),
    // así que no hace falta 'include' ni CORS con credenciales.
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (response.ok) {
    return response.status === 204 ? (null as T) : ((await response.json()) as T)
  }

  // Access token vencido: se intenta renovar UNA vez con la cookie del
  // refresh token antes de rendirse. `auth` excluye la propia llamada a
  // /auth/refresh, que nunca debe reintentarse a sí misma.
  if (response.status === 401 && auth) {
    if (!retried && (await refreshAfterUnauthorized(marker, token)) && marker === getSessionMarker()) {
      return request<T>(path, options, true)
    }
    discardRejectedToken(marker, token)
  }

  return throwResponseError(response)
}

// Variante de `request` para las respuestas no-JSON del API (el PDF del
// certificado, el audio del saludo); repite el reintento de sesión en vez de
// compartir código porque el cuerpo se lee de dos formas distintas.
async function requestBlob(
  path: string,
  options: { method?: string; body?: unknown } = {},
  retried = false,
): Promise<Blob> {
  const { method = 'POST', body } = options
  const marker = getSessionMarker()
  const token = getToken()

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: requestHeaders(body, token),
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) {
    if (response.status === 401 && !retried && (await refreshAfterUnauthorized(marker, token)) && marker === getSessionMarker()) {
      return requestBlob(path, options, true)
    }
    if (response.status === 401) {
      discardRejectedToken(marker, token)
    }
    throw new ApiError('No se pudo obtener el archivo.', response.status)
  }

  return response.blob()
}

export function register(credentials: Credentials): Promise<PendingRegistration> {
  return request<PendingRegistration>('/auth/register', {
    method: 'POST',
    body: credentials,
    auth: false,
  })
}

export function changePendingEmail(change: PendingEmailChange): Promise<PendingRegistration> {
  return request<PendingRegistration>('/auth/change-pending-email', {
    method: 'POST',
    body: change,
    auth: false,
  })
}

export function login(email: string, password: string): Promise<Session> {
  return request<Session>('/auth/login', {
    method: 'POST',
    body: { email, password },
    auth: false,
  })
}

// La respuesta es la misma exista o no la cuenta (issue #256, ver el
// backend): este llamado nunca revela si el correo está registrado.
export function forgotPassword(email: string): Promise<null> {
  return request<null>('/auth/forgot-password', {
    method: 'POST',
    body: { email },
    auth: false,
  })
}

export function resetPassword(token: string, password: string): Promise<null> {
  return request<null>('/auth/reset-password', {
    method: 'POST',
    body: { token, password },
    auth: false,
  })
}

// Responde como login: confirmar el correo deja la sesión iniciada.
export function confirmEmail(token: string): Promise<Session> {
  return request<Session>('/auth/confirm-email', {
    method: 'POST',
    body: { token },
    auth: false,
  })
}

// Misma discreción que forgotPassword: la respuesta no distingue cuenta
// inexistente de ya confirmada.
export function resendConfirmation(email: string): Promise<null> {
  return request<null>('/auth/resend-confirmation', {
    method: 'POST',
    body: { email },
    auth: false,
  })
}

export function fetchMe(): Promise<Participant> {
  return request<Participant>('/auth/me')
}

export function patchMe(changes: { onboardingVisto: boolean }): Promise<Participant> {
  return request<Participant>('/auth/me', { method: 'PATCH', body: changes })
}

export function createRun(run: RunPayload): Promise<RunSummary> {
  return request<RunSummary>('/runs', { method: 'POST', body: run })
}

export function fetchMyRuns(): Promise<RunSummary[]> {
  return request<RunSummary[]>('/runs/me')
}

/** 404 si `modulo` no tiene gating configurado en el backend. */
export function fetchProgress(module: string): Promise<Progress> {
  return request<Progress>(`/runs/progreso/${module}`)
}

export function restartModule(module: string): Promise<Progress> {
  return request<Progress>(`/runs/progreso/${module}/reiniciar`, { method: 'POST' })
}

// --- Administración (solo rol ADMIN) ---

export interface AdminParticipant {
  id: string
  createdAt: string
  nombre: string | null
  apellido: string | null
  email: string | null
  activo: boolean
  certificado?: AdminCertificateStatus | null
}

export interface AdminCertificateStatus {
  id: string
  emitidoAt: string
  revocadoAt: string | null
}

/** Una corrida del estudio, seudonimizada. Sin ningún dato personal. */
export interface RunResult {
  seudonimo: string
  department: string | null
  scenarioId: string
  version: number
  outcome: RunOutcome
  score: number
  endingId: string
  durationMs: number
  startedAt: string
  finishedAt: string
}

export function fetchParticipants(): Promise<AdminParticipant[]> {
  return request<AdminParticipant[]>('/admin/participantes')
}

export function changeParticipantStatus(
  id: string,
  active: boolean,
): Promise<AdminParticipant> {
  return request<AdminParticipant>(`/admin/participantes/${id}/estado`, {
    method: 'PATCH',
    body: { activo: active },
  })
}

export function resetParticipantPassword(id: string): Promise<{ password: string }> {
  return request<{ password: string }>(`/admin/participantes/${id}/restablecer-password`, {
    method: 'POST',
  })
}

export function deleteParticipant(id: string): Promise<null> {
  return request<null>(`/admin/participantes/${id}`, { method: 'DELETE' })
}

export function revokeCertificate(id: string): Promise<null> {
  return request<null>(`/admin/certificados/${id}/revocar`, { method: 'PATCH' })
}

export function restoreCertificate(id: string): Promise<null> {
  return request<null>(`/admin/certificados/${id}/restaurar`, { method: 'PATCH' })
}

export function fetchResults(): Promise<RunResult[]> {
  return request<RunResult[]>('/runs/resultados')
}

export interface CreateTrainerInput {
  nombre: string
  apellido: string
  email: string
}

export function fetchTrainers(): Promise<AdminParticipant[]> {
  return request<AdminParticipant[]>('/admin/trainers')
}

export function createTrainer(input: CreateTrainerInput): Promise<{ password: string }> {
  return request<{ password: string }>('/admin/trainers', { method: 'POST', body: input })
}

export function changeTrainerStatus(
  id: string,
  active: boolean,
): Promise<AdminParticipant> {
  return request<AdminParticipant>(`/admin/trainers/${id}/estado`, {
    method: 'PATCH',
    body: { activo: active },
  })
}

export function resetTrainerPassword(id: string): Promise<{ password: string }> {
  return request<{ password: string }>(`/admin/trainers/${id}/restablecer-password`, {
    method: 'POST',
  })
}

// --- Certificado (spec 2026-09-03-gamificacion-y-certificado-design.md) ---

/** Un solo salto a través del cliente: lo firma `entrenamiento` cuando todos
 *  los módulos están aprobados, y `identidad` lo canjea. Vive 5 minutos; el
 *  frontend no la guarda entre pantallas, la pide de nuevo cada vez. */
export interface Certificate {
  codigo: string
  emitidoAt: string
  modulos: string[]
  horas: number
  calificacion: number
}

export interface CertificateStatus {
  estado: 'sin-emitir' | 'vigente' | 'revocado'
  modulos: string[]
}

export function fetchCertificateStatus(): Promise<CertificateStatus> {
  return request<CertificateStatus>('/certificados/me')
}

export interface CertificateVerification {
  valido: boolean
  emitidoAt?: string
  horas?: number
  calificacion?: number
  modulos?: string[]
}

/** 409 (`ApiError`) si todavía falta algún módulo por aprobar; el mensaje del
 *  servidor ya lo dice. */
export function fetchAttestation(): Promise<{ atestacion: string }> {
  return request<{ atestacion: string }>('/runs/atestacion')
}

export function issueCertificate(attestation: string): Promise<Certificate> {
  return request<Certificate>('/certificados', { method: 'POST', body: { atestacion: attestation } })
}

export function downloadCertificatePdf(attestation?: string): Promise<Blob> {
  return requestBlob('/certificados/pdf', attestation === undefined
    ? { method: 'GET' }
    : { body: { atestacion: attestation } })
}

/** Pública, sin sesión: no pasa por `auth`. */
export function verifyCertificate(code: string): Promise<CertificateVerification> {
  return request<CertificateVerification>(`/certificados/verificar/${code}`, { auth: false })
}

// --- Narración (saludo personalizado) ---

/** Sin body: el nombre sale del participante autenticado, nunca de aquí. */
export function fetchGreetingAudio(): Promise<Blob> {
  return requestBlob('/narracion/saludo', { method: 'GET' })
}

export interface AssessmentStatus {
  pretestRequired: boolean
  baselineMissing: boolean
  pretestCompleted: boolean
  posttestAvailable: boolean
  posttestCompleted: boolean
}

export interface Questionnaire {
  version: number
  ageRanges: string[]
  genders: string[]
  questions: { id: number; prompt: string; options: string[] }[]
}

export interface AssessmentPayload {
  phase: 'PRE' | 'POST'
  version: number
  ageRange: string
  gender: string
  answers: number[]
}

export interface AssessmentResponse {
  ageRange: string
  gender: string
  answers: number[]
  score: number
}

export interface AssessmentResult {
  pseudonym: string
  department: string | null
  version: number
  baselineMissing: boolean
  pretest: AssessmentResponse | null
  posttest: AssessmentResponse | null
  improvement: number | null
}

export interface AssessmentResults {
  rows: AssessmentResult[]
  participantCount: number
  measurementCount: number
}

export interface SusStatus {
  version: number
  available: boolean
  completed: boolean
}

export interface SusPayload {
  version: number
  answers: number[]
}

export interface SusResult {
  pseudonym: string
  department: string | null
  version: number
  answers: number[]
  score: number
}

export interface SusResults {
  rows: SusResult[]
  participantCount: number
  responseCount: number
}

export function fetchAssessmentStatus(): Promise<AssessmentStatus> {
  return request<AssessmentStatus>('/assessments/status')
}

export function fetchQuestionnaire(): Promise<Questionnaire> {
  return request<Questionnaire>('/assessments/questionnaire')
}

export function submitAssessment(payload: AssessmentPayload): Promise<AssessmentStatus> {
  return request<AssessmentStatus>('/assessments', { method: 'POST', body: payload })
}

function resultsQuery(from?: string, to?: string): string {
  const params = new URLSearchParams()
  if (from) params.set('desde', from)
  if (to) params.set('hasta', to)
  const query = params.toString()
  return query ? `?${query}` : ''
}

export function fetchAssessmentResults(from?: string, to?: string): Promise<AssessmentResults> {
  return request<AssessmentResults>(`/assessments/results${resultsQuery(from, to)}`)
}

export function fetchSusStatus(): Promise<SusStatus> {
  return request<SusStatus>('/sus/status')
}

export function submitSusSurvey(payload: SusPayload): Promise<SusStatus> {
  return request<SusStatus>('/sus', { method: 'POST', body: payload })
}

export function fetchSusResults(from?: string, to?: string): Promise<SusResults> {
  return request<SusResults>(`/sus/results${resultsQuery(from, to)}`)
}
