import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  changePendingEmail,
  confirmEmail,
  createRun,
  downloadCertificatePdf,
  issueCertificate,
  fetchAttestation,
  fetchGreetingAudio,
  fetchMe,
  fetchAssessmentStatus,
  fetchQuestionnaire,
  fetchAssessmentResults,
  fetchSusStatus,
  submitSusSurvey,
  fetchSusResults,
  submitAssessment,
  forgotPassword,
  getToken,
  login,
  register,
  resendConfirmation,
  resetPassword,
  restoreCertificate,
  setToken,
  verifyCertificate,
} from './api'

function mockFetch(response: Partial<Response> & { json?: () => Promise<unknown> }) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({}),
    ...response,
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function runFixture() {
  return {
    scenarioId: 'smishing/cambio-numero',
    version: 1,
    outcome: 'CORRECTO' as const,
    score: 100,
    endingId: 'e_verifica',
    durationMs: 1000,
    startedAt: '2026-08-01T10:00:00.000Z',
    decisions: [],
  }
}

describe('api', () => {
  beforeEach(() => {
    localStorage.clear()
    setToken(null)
  })

  it('adjunta el token guardado en las peticiones autenticadas', async () => {
    setToken('t0ken')
    expect(localStorage.getItem('mic-access-token')).toBeNull()
    const fetchMock = mockFetch({ json: () => Promise.resolve({ id: 'p1' }) })

    await fetchMe()

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t0ken')
  })

  it('restaura el certificado indicado con la sesión y sin cuerpo', async () => {
    setToken('sesion-supervisor')
    const fetchMock = mockFetch({ status: 204 })

    expect(await restoreCertificate('certificado-1')).toBeNull()
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/certificados/certificado-1/restaurar', expect.objectContaining({
      method: 'PATCH',
      body: undefined,
      headers: { Authorization: 'Bearer sesion-supervisor' },
    }))
  })

  it.each([
    ['estado', fetchAssessmentStatus, '/api/assessments/status', { pretestRequired: true, baselineMissing: false, pretestCompleted: false, posttestAvailable: false, posttestCompleted: false }],
    ['cuestionario', fetchQuestionnaire, '/api/assessments/questionnaire', { version: 1, ageRanges: ['18 - 29 años'], genders: ['Prefiero no decirlo'], questions: [{ id: 1, prompt: '¿Qué harías?', options: ['Verificar', 'No estoy seguro/a.'] }] }],
    ['resultados', fetchAssessmentResults, '/api/assessments/results', { rows: [{ pseudonym: 'P007', version: 1, baselineMissing: true, pretest: null, posttest: null, improvement: null }], participantCount: 1, measurementCount: 0 }],
  ] as const)('consulta %s en entrenamiento con la sesión y sin enviar datos personales', async (_name, load, url, response) => {
    setToken('sesion-estudio')
    const fetchMock = mockFetch({ json: () => Promise.resolve(response) })

    expect(await load()).toEqual(response)

    const [requestedUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(requestedUrl).toBe(url)
    expect(init.method).toBe('GET')
    expect(init.body).toBeUndefined()
    expect(init.headers).toEqual({ Authorization: 'Bearer sesion-estudio' })
  })

  it('consulta el estado SUS con la sesión y envía respuestas sin datos personales', async () => {
    setToken('sesion-estudio')
    const saved = { version: 1, available: true, completed: false }
    const fetchMock = mockFetch({ json: () => Promise.resolve(saved) })

    expect(await fetchSusStatus()).toEqual(saved)
    expect(await submitSusSurvey({ version: 1, answers: Array(10).fill(4) })).toEqual(saved)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const statusCall = fetchMock.mock.calls[0] as [string, RequestInit]
    const submitCall = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(statusCall[0]).toBe('/api/sus/status')
    expect(submitCall[0]).toBe('/api/sus')
    expect(JSON.parse(submitCall[1].body as string)).toEqual({ version: 1, answers: Array(10).fill(4) })
    expect(submitCall[1].headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer sesion-estudio' })
  })

  it('consulta resultados SUS por seudónimo, respuestas y puntaje', async () => {
    const results = { rows: [{ pseudonym: 'P007', version: 1, answers: Array(10).fill(3), score: 50 }], participantCount: 1, responseCount: 1 }
    const fetchMock = mockFetch({ json: () => Promise.resolve(results) })
    expect(await fetchSusResults()).toEqual(results)
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[0]).toBe('/api/sus/results')
  })

  it.each([
    [fetchAssessmentResults, '2026-09-01', undefined, '/api/assessments/results?desde=2026-09-01'],
    [fetchSusResults, undefined, '2026-09-30', '/api/sus/results?hasta=2026-09-30'],
    [fetchAssessmentResults, '2026-09-01', '2026-09-30', '/api/assessments/results?desde=2026-09-01&hasta=2026-09-30'],
  ] as const)('envía los límites de fechas presentes al solicitar resultados (%#)', async (load, from, to, url) => {
    const fetchMock = mockFetch({})
    await load(from, to)
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ method: 'GET' }))
  })

  it('envía las respuestas a entrenamiento sin identidad ni consentimiento adicional', async () => {
    setToken('sesion-estudio')
    const saved = { pretestRequired: false, baselineMissing: false, pretestCompleted: true, posttestAvailable: false, posttestCompleted: false }
    const fetchMock = mockFetch({ json: () => Promise.resolve(saved) })

    expect(await submitAssessment({ phase: 'PRE', version: 1, ageRange: '18 - 29 años', gender: 'Prefiero no decirlo', answers: Array(21).fill(2) })).toEqual(saved)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/assessments')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer sesion-estudio' })
    expect(JSON.parse(init.body as string)).toEqual({ phase: 'PRE', version: 1, ageRange: '18 - 29 años', gender: 'Prefiero no decirlo', answers: Array(21).fill(2) })
  })

  it('no manda token en login', async () => {
    setToken('t0ken')
    const fetchMock = mockFetch({
      json: () => Promise.resolve({ accessToken: 'nuevo', participant: {} }),
    })

    await login('a@b.com', 'secreta12')

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('forgotPassword manda el correo a /auth/forgot-password sin token', async () => {
    setToken('t0ken')
    const fetchMock = mockFetch({ ok: true, status: 204, json: () => Promise.resolve(null) })

    await forgotPassword('a@b.com')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/auth/forgot-password')
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(JSON.parse(init.body as string)).toEqual({ email: 'a@b.com' })
  })

  it('resetPassword manda el token y la contraseña nueva a /auth/reset-password', async () => {
    const fetchMock = mockFetch({ ok: true, status: 204, json: () => Promise.resolve(null) })

    await resetPassword('token-abc', 'ClaveNueva123!')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/auth/reset-password')
    expect(JSON.parse(init.body as string)).toEqual({
      token: 'token-abc',
      password: 'ClaveNueva123!',
    })
  })

  it('register devuelve la cuenta pendiente y el estado del envío', async () => {
    mockFetch({ json: () => Promise.resolve({ email: 'ana@correo.com', emailSent: false }) })

    const result = await register({
      nombre: 'Ana',
      apellido: 'Pérez',
      email: 'ana@correo.com',
      cedula: '1710034065',
      password: 'ClaveSegura123!',
      department: 'Biblioteca',
    })

    expect(result).toEqual({ email: 'ana@correo.com', emailSent: false })
  })

  it('changePendingEmail corrige el registro pendiente sin sesión', async () => {
    setToken('t0ken')
    const newEmail = 'ana@correo.com'
    const fetchMock = mockFetch({ json: () => Promise.resolve({ email: newEmail, emailSent: true }) })
    const change = { cedula: '1710034065', password: 'ClaveSegura123!', newEmail }

    expect(await changePendingEmail(change)).toEqual({ email: newEmail, emailSent: true })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/auth/change-pending-email')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(JSON.parse(init.body as string)).toEqual(change)
  })

  it('confirmEmail manda el token, sin sesión (auth: false)', async () => {
    setToken('t0ken')
    const fetchMock = mockFetch({ json: () => Promise.resolve(null) })

    await confirmEmail('un-token')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/auth/confirm-email')
    expect(JSON.parse(init.body as string)).toEqual({ token: 'un-token' })
    expect((init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined()
  })

  it('resendConfirmation manda el correo, sin sesión (auth: false)', async () => {
    setToken('t0ken')
    const fetchMock = mockFetch({ json: () => Promise.resolve(null) })

    await resendConfirmation('ana@correo.com')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/auth/resend-confirmation')
    expect(JSON.parse(init.body as string)).toEqual({ email: 'ana@correo.com' })
    expect((init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined()
  })

  // Sin descartarlo, la app queda en un bucle de 401 sin llegar al login.
  it('descarta el token cuando el servidor responde 401', async () => {
    setToken('vencido')
    mockFetch({
      ok: false,
      status: 401,
      json: () => Promise.resolve({ message: 'Token inválido o expirado.' }),
    })

    await expect(fetchMe()).rejects.toBeInstanceOf(ApiError)
    expect(getToken()).toBeNull()
  })

  it('conserva el token ante errores que no son 401', async () => {
    setToken('valido')
    mockFetch({ ok: false, status: 500, json: () => Promise.resolve(null) })

    await expect(fetchMe()).rejects.toMatchObject({ status: 500 })
    expect(getToken()).toBe('valido')
  })

  it('renueva la sesión con la cookie del refresh y reintenta la petición original', async () => {
    setToken('vencido')

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ message: 'Token inválido o expirado.' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ accessToken: 'nuevo', participant: {} }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ id: 'p1' }),
      })
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchMe()).resolves.toEqual({ id: 'p1' })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(getToken()).toBe('nuevo')

    // Sin body: el refresh token va en la cookie httpOnly que manda el propio
    // navegador, `credentials: 'same-origin'` es lo único que lo adjunta.
    const [refreshUrl, refreshInit] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(refreshUrl).toContain('/auth/refresh')
    expect(refreshInit.body).toBeUndefined()
    expect(refreshInit.credentials).toBe('same-origin')
  })

  it('descarta el access token si el refresh también falla', async () => {
    setToken('vencido')

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({}) })
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchMe()).rejects.toBeInstanceOf(ApiError)
    expect(getToken()).toBeNull()
  })

  it('puede volver a renovar si la primera renovación falló por la red', async () => {
    setToken('vencido')
    const denied = () => new Response('{}', { status: 401 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(denied())
      .mockRejectedValueOnce(new Error('Sin conexión'))
      .mockResolvedValueOnce(denied())
      .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'nuevo', participant: { id: 'p1' } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'p1' })))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchMe()).rejects.toThrow('Sin conexión')
    await expect(fetchMe()).resolves.toEqual({ id: 'p1' })
    expect(getToken()).toBe('nuevo')
  })

  // Nest manda `message` como arreglo cuando falla la validación del DTO.
  it('usa el primer mensaje cuando el error trae un arreglo', async () => {
    mockFetch({
      ok: false,
      status: 400,
      json: () =>
        Promise.resolve({ message: ['El correo no tiene un formato válido.', 'otro'] }),
    })

    await expect(createRun(runFixture())).rejects.toThrow(
      'El correo no tiene un formato válido.',
    )
  })

  it('cae en un mensaje genérico cuando la respuesta no trae detalle', async () => {
    mockFetch({
      ok: false,
      status: 502,
      json: () => Promise.reject(new Error('no es json')),
    })

    await expect(fetchMe()).rejects.toThrow(
      'No pudimos completar la solicitud. Inténtalo de nuevo en unos minutos.',
    )
  })

  it('no expone al usuario el error interno que devuelve el servidor', async () => {
    mockFetch({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ message: 'Internal server error' }),
    })

    await expect(login('ana@correo.com', 'secreta12')).rejects.toThrow(
      'No pudimos completar la solicitud. Inténtalo de nuevo en unos minutos.',
    )
  })
})

describe('api · certificado', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('fetchAttestation pide GET /runs/atestacion con el token', async () => {
    setToken('t0ken')
    const fetchMock = mockFetch({ json: () => Promise.resolve({ atestacion: 'un.jwt.firmado' }) })

    await expect(fetchAttestation()).resolves.toEqual({ atestacion: 'un.jwt.firmado' })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/runs/atestacion')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t0ken')
  })

  it('issueCertificate manda la atestación en el cuerpo, no como query', async () => {
    setToken('t0ken')
    const fetchMock = mockFetch({
      json: () => Promise.resolve({ codigo: 'SW-AAAA-BBBB', emitidoAt: 'x', modulos: [], horas: 4 }),
    })

    await issueCertificate('un.jwt.firmado')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/certificados')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ atestacion: 'un.jwt.firmado' })
  })

  it('verifyCertificate no manda el token de sesión: es una ruta pública', async () => {
    setToken('t0ken')
    const fetchMock = mockFetch({ json: () => Promise.resolve({ valido: true }) })

    await verifyCertificate('SW-AAAA-BBBB')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/certificados/verificar/SW-AAAA-BBBB')
    expect((init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined()
  })

  it('downloadCertificatePdf devuelve el blob de la respuesta', async () => {
    setToken('t0ken')
    const pdf = new Blob(['%PDF-'])
    mockFetch({ blob: () => Promise.resolve(pdf) })

    const result = await downloadCertificatePdf('un.jwt.firmado')

    expect(result).toBe(pdf)
  })

  // Mismo mecanismo que el resto del API: si el access token venció justo
  // entre pedir la atestación y descargar el PDF, se renueva una vez y se
  // reintenta, en vez de fallar la descarga por una expiración de segundos.
  it('downloadCertificatePdf renueva la sesión y reintenta si el access token venció', async () => {
    setToken('vencido')
    const pdf = new Blob(['%PDF-'])

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ accessToken: 'nuevo', participant: {} }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, blob: () => Promise.resolve(pdf) })
    vi.stubGlobal('fetch', fetchMock)

    await expect(downloadCertificatePdf('un.jwt.firmado')).resolves.toBe(pdf)

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(getToken()).toBe('nuevo')
  })

  it('downloadCertificatePdf sin sesión que renovar, descarta el token y lanza ApiError', async () => {
    setToken('vencido')
    mockFetch({ ok: false, status: 401 })

    await expect(downloadCertificatePdf('un.jwt.firmado')).rejects.toBeInstanceOf(ApiError)
    expect(getToken()).toBeNull()
  })
})

describe('api · narración', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('fetchGreetingAudio pide GET /narracion/saludo con el token y devuelve el blob', async () => {
    setToken('t0ken')
    const audio = new Blob(['mp3-falso'])
    const fetchMock = mockFetch({ blob: () => Promise.resolve(audio) })

    const result = await fetchGreetingAudio()

    expect(result).toBe(audio)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/narracion/saludo')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t0ken')
  })
})
