import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminParticipant, RunResult } from '../lib/api'
import Admin from './Admin'

const api = vi.hoisted(() => ({
  changeParticipantStatus: vi.fn(),
  changeTrainerStatus: vi.fn(),
  createTrainer: vi.fn(),
  deleteParticipant: vi.fn(),
  fetchParticipants: vi.fn(),
  fetchResults: vi.fn(),
  fetchAssessmentResults: vi.fn(),
  fetchSusResults: vi.fn(),
  fetchTrainers: vi.fn(),
  resetParticipantPassword: vi.fn(),
  resetTrainerPassword: vi.fn(),
  restoreCertificate: vi.fn(),
}))
const csv = vi.hoisted(() => ({ downloadCsv: vi.fn() }))

vi.mock('../lib/api', () => api)
vi.mock('../lib/resultsCsv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/resultsCsv')>()),
  downloadCsv: csv.downloadCsv,
}))
vi.mock('../components/AppHeader', () => ({ default: () => <header>SAFE-Web</header> }))

const ANA: AdminParticipant = {
  id: 'a1',
  createdAt: '2026-09-01T10:00:00.000Z',
  nombre: 'Ana',
  apellido: 'Paz',
  email: 'ana@example.com',
  activo: true,
}

const CERTIFICATE = {
  id: 'certificado-1',
  emitidoAt: '2026-09-01T00:00:00Z',
  revocadoAt: '2026-09-02T00:00:00Z',
}

function run(seudonimo: string, scenarioId: string, overrides: Partial<RunResult> = {}): RunResult {
  return {
    seudonimo,
    department: null,
    scenarioId,
    version: 1,
    outcome: 'CORRECTO',
    score: 100,
    endingId: 'fin',
    durationMs: 120000,
    startedAt: '2026-09-01T10:00:00Z',
    finishedAt: '2026-09-01T10:02:00Z',
    ...overrides,
  }
}

async function renderAdmin() {
  render(<Admin />)
  await act(async () => {})
}

async function openTab(name: string) {
  fireEvent.click(screen.getByRole('tab', { name }))
  await act(async () => {})
}

async function confirm(label: string) {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }))
  await act(async () => {})
}

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchParticipants.mockResolvedValue([ANA])
  api.fetchTrainers.mockResolvedValue([])
  api.fetchResults.mockResolvedValue([])
  api.fetchAssessmentResults.mockResolvedValue({ rows: [], participantCount: 0, measurementCount: 0 })
  api.fetchSusResults.mockResolvedValue({ rows: [], participantCount: 0, responseCount: 0 })
})

describe('Admin · participantes', () => {
  it('muestra nombre y correo, sin seudónimo', async () => {
    await renderAdmin()
    expect(screen.getByText('Ana Paz')).toBeDefined()
    expect(screen.getByText('ana@example.com')).toBeDefined()
    expect(screen.queryByText(/Seudónimo/)).toBeNull()
  })

  it.each([
    ['Nombre', ['Ana Paz', 'Beto Ruiz', 'Carla Sol'], ['Carla Sol', 'Beto Ruiz', 'Ana Paz']],
    ['Correo', ['Beto Ruiz', 'Carla Sol', 'Ana Paz'], ['Ana Paz', 'Carla Sol', 'Beto Ruiz']],
    ['Fecha', ['Carla Sol', 'Ana Paz', 'Beto Ruiz'], ['Beto Ruiz', 'Ana Paz', 'Carla Sol']],
    ['Estado', ['Beto Ruiz', 'Carla Sol', 'Ana Paz'], ['Carla Sol', 'Ana Paz', 'Beto Ruiz']],
    ['Certificado', ['Carla Sol', 'Beto Ruiz', 'Ana Paz'], ['Ana Paz', 'Beto Ruiz', 'Carla Sol']],
  ])('ordena por %s en ambas direcciones', async (label, ascending, descending) => {
    api.fetchParticipants.mockResolvedValue([
      { ...ANA, id: 'c3', nombre: 'Carla', apellido: 'Sol', email: 'medio@example.com', createdAt: '2026-08-01T10:00:00Z' },
      { ...ANA, id: 'b2', nombre: 'Beto', apellido: 'Ruiz', email: 'antes@example.com', activo: false, createdAt: '2026-10-01T10:00:00Z', certificado: CERTIFICATE },
      { ...ANA, email: 'ultimo@example.com', certificado: { ...CERTIFICATE, id: 'certificado-2', revocadoAt: null } },
    ])
    await renderAdmin()

    const heading = screen.getByRole('button', { name: new RegExp(`^Ordenar por ${label}`) })
    const header = heading.closest('th')
    const names = () => screen.getAllByRole('row').slice(1)
      .map((row) => within(row).getAllByRole('cell')[0]?.textContent?.trim())

    if (label !== 'Nombre') fireEvent.click(heading)
    expect(header?.getAttribute('aria-sort')).toBe('ascending')
    expect(names()).toEqual(ascending)
    fireEvent.click(heading)
    expect(header?.getAttribute('aria-sort')).toBe('descending')
    expect(names()).toEqual(descending)
  })

  it('desactivar pide confirmación y actualiza la fila', async () => {
    api.changeParticipantStatus.mockResolvedValue({ ...ANA, activo: false })
    await renderAdmin()
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }))
    await confirm('Sí, desactivar')
    expect(api.changeParticipantStatus).toHaveBeenCalledWith('a1', false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Desactivada')).toBeDefined()
  })

  it('restablecer muestra la contraseña nueva una vez', async () => {
    api.resetParticipantPassword.mockResolvedValue({ password: 'Nueva-123' })
    await renderAdmin()
    fireEvent.click(screen.getByRole('button', { name: 'Clave' }))
    await confirm('Sí, restablecer')
    expect(screen.getByText('Nueva-123')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Ya la copié, ocultar contraseña' }))
    expect(screen.queryByText('Nueva-123')).toBeNull()
  })

  it('eliminar quita la fila', async () => {
    api.deleteParticipant.mockResolvedValue(undefined)
    await renderAdmin()
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))
    await confirm('Sí, eliminar')
    expect(api.deleteParticipant).toHaveBeenCalledWith('a1')
    expect(screen.queryByText('Ana Paz')).toBeNull()
  })

  it('restaurar pide confirmación y devuelve la vigencia a la fila revocada', async () => {
    api.fetchParticipants.mockResolvedValue([ANA, { ...ANA, id: 'a2', certificado: CERTIFICATE }])
    api.restoreCertificate.mockResolvedValue(null)
    await renderAdmin()

    const restore = screen.getByRole('button', { name: 'Restaurar' })
    fireEvent.click(restore)
    expect(api.restoreCertificate).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'No, cancelar' }))
    expect(api.restoreCertificate).not.toHaveBeenCalled()

    fireEvent.click(restore)
    await confirm('Sí, restaurar')
    expect(api.restoreCertificate).toHaveBeenCalledWith('certificado-1')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Vigente')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Revocar' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Restaurar' })).toBeNull()
  })

  it('un fallo al restaurar conserva el certificado revocado y muestra el error', async () => {
    api.fetchParticipants.mockResolvedValue([{ ...ANA, certificado: CERTIFICATE }])
    api.restoreCertificate.mockRejectedValue(new Error('No existe ese certificado.'))
    await renderAdmin()

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }))
    await confirm('Sí, restaurar')

    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('No existe ese certificado.')
    expect(screen.getByText('Revocado')).toBeDefined()
  })
})

describe('Admin · testers', () => {
  it('sin testers muestra el aviso vacío', async () => {
    await renderAdmin()
    await openTab('Testers')
    expect(screen.getByText('Todavía no hay testers creados.')).toBeDefined()
  })

  it('crear tester en el modal muestra la contraseña inicial y recarga la lista', async () => {
    api.createTrainer.mockResolvedValue({ password: 'Inicial-1' })
    await renderAdmin()
    await openTab('Testers')
    fireEvent.click(screen.getByRole('button', { name: 'Crear tester' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Nombre'), { target: { value: 'Teo' } })
    fireEvent.change(within(dialog).getByLabelText('Apellido'), { target: { value: 'Ruiz' } })
    fireEvent.change(within(dialog).getByLabelText('Correo'), { target: { value: 'teo@example.com' } })
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    await act(async () => {})

    expect(api.createTrainer).toHaveBeenCalledWith({ nombre: 'Teo', apellido: 'Ruiz', email: 'teo@example.com' })
    expect(screen.getByRole('heading', { name: 'Tester creado' })).toBeDefined()
    expect(screen.getByText('Inicial-1')).toBeDefined()
    expect(api.fetchTrainers).toHaveBeenCalledTimes(2)
  })

  it('un error al crear se muestra dentro del modal', async () => {
    api.createTrainer.mockRejectedValue(new Error('Ese correo ya existe.'))
    await renderAdmin()
    await openTab('Testers')
    fireEvent.click(screen.getByRole('button', { name: 'Crear tester' }))
    fireEvent.submit(screen.getByRole('dialog').querySelector('form') as HTMLFormElement)
    await act(async () => {})
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('Ese correo ya existe.')
  })

  it('activar y restablecer la clave de un tester', async () => {
    const teo = { ...ANA, id: 't1', nombre: 'Teo', activo: false }
    api.fetchTrainers.mockResolvedValue([teo])
    api.changeTrainerStatus.mockResolvedValue({ ...teo, activo: true })
    api.resetTrainerPassword.mockResolvedValue({ password: 'Tester-9' })
    await renderAdmin()
    await openTab('Testers')

    fireEvent.click(screen.getByRole('button', { name: 'Activar' }))
    await confirm('Sí, activar')
    expect(api.changeTrainerStatus).toHaveBeenCalledWith('t1', true)
    expect(screen.getByText('Activa')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Clave' }))
    await confirm('Sí, restablecer')
    expect(api.resetTrainerPassword).toHaveBeenCalledWith('t1')
    expect(screen.getByText('Tester-9')).toBeDefined()
  })
})

describe('Admin · resultados', () => {
  it('sin corridas lo dice', async () => {
    await renderAdmin()
    await openTab('Resultados')
    expect(screen.getByText('No hay corridas para este rango.')).toBeDefined()
  })

  it('un error de carga se muestra', async () => {
    api.fetchResults.mockRejectedValue(new Error('Sin conexión'))
    await renderAdmin()
    await openTab('Resultados')
    expect(screen.getByRole('alert').textContent).toBe('Sin conexión')
  })

  it('usa días de Ecuador y aplica el rango también al CSV', async () => {
    api.fetchResults.mockResolvedValue([
      run('P001', 'phishing/x', { finishedAt: '2026-09-01T04:59:59Z' }),
      run('P002', 'phishing/x', { finishedAt: '2026-09-01T05:00:00Z' }),
      run('P003', 'phishing/x', { finishedAt: '2026-09-02T04:59:59Z' }),
      run('P004', 'phishing/x', { finishedAt: '2026-09-02T05:00:00Z' }),
    ])
    await renderAdmin()
    await openTab('Resultados')

    const from = screen.getByLabelText<HTMLInputElement>('Desde')
    const to = screen.getByLabelText<HTMLInputElement>('Hasta')
    const exportButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Exportar CSV' })
    fireEvent.change(to, { target: { value: '2026-09-01' } })
    expect(screen.getByText('Participantes: 3 · Corridas: 3')).toBeDefined()
    fireEvent.change(from, { target: { value: '2026-09-01' } })
    expect(screen.getByText('Participantes: 2 · Corridas: 2')).toBeDefined()
    fireEvent.click(exportButton)
    const [, content] = csv.downloadCsv.mock.calls[0] as [string, string]
    expect(content).toContain('P002')
    expect(content).toContain('P003')
    expect(content).not.toContain('P001')
    expect(content).not.toContain('P004')

    fireEvent.change(from, { target: { value: '2026-09-02' } })
    expect(screen.getByRole('alert').textContent).toContain('La fecha inicial')
    expect(exportButton.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
    expect(from.value).toBe('')
    expect(to.value).toBe('')
    expect(exportButton.disabled).toBe(false)
    expect(screen.getByText('Participantes: 4 · Corridas: 4')).toBeDefined()
  })

  it('agrupa por seudónimo, filtra por módulo y exporta lo visible', async () => {
    api.fetchResults.mockResolvedValue([
      run('P001', 'phishing/x', { durationMs: 60000 }),
      run('P001', 'smishing/y', { outcome: 'INCORRECTO', score: 0 }),
      run('P002', 'phishing/z', { outcome: 'PARCIAL', score: 50 }),
    ])
    await renderAdmin()
    await openTab('Resultados')

    expect(screen.getByText('Participantes: 2 · Corridas: 3')).toBeDefined()
    expect(screen.getByText('1/2 correctas')).toBeDefined()
    expect(screen.getAllByText('Puntaje medio 50')).toHaveLength(2)
    expect(screen.getByText('3 min')).toBeDefined()

    fireEvent.change(screen.getByLabelText('Módulo'), { target: { value: 'phishing' } })
    expect(screen.getByText('Participantes: 2 · Corridas: 2')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }))
    const [filename, content] = csv.downloadCsv.mock.calls[0] as [string, string]
    expect(filename).toMatch(/^resultados-phishing-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(content).toContain('P002')
    expect(content).not.toContain('smishing/y')

    fireEvent.change(screen.getByLabelText('Módulo'), { target: { value: 'vishing' } })
    expect(screen.getByText('No hay corridas para este rango.')).toBeDefined()
  })
})


describe('Admin · evaluaciones', () => {
  it('omite consultas con fechas invertidas y vuelve a consultar al limpiar', async () => {
    await renderAdmin()
    await openTab('Evaluaciones')

    const from = screen.getByLabelText<HTMLInputElement>('Desde')
    const to = screen.getByLabelText<HTMLInputElement>('Hasta')
    fireEvent.change(from, { target: { value: '2026-09-02' } })
    await act(async () => {})
    expect(api.fetchAssessmentResults).toHaveBeenLastCalledWith('2026-09-02', undefined)
    fireEvent.change(to, { target: { value: '2026-09-01' } })
    expect(screen.getByRole('alert').textContent).toContain('La fecha inicial')
    expect(api.fetchAssessmentResults).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/Mediciones en rango/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
    await act(async () => {})
    expect(api.fetchAssessmentResults).toHaveBeenLastCalledWith(undefined, undefined)
    expect(screen.getByText('Participantes: 0 · Mediciones en rango: 0')).toBeDefined()
  })

  it('exporta pares y pendientes sin mostrar nombres ni correos en la pestaña', async () => {
    api.fetchAssessmentResults.mockResolvedValue({
      rows: [{ pseudonym: 'P007', department: null, version: 1, baselineMissing: true, pretest: null, posttest: { ageRange: '30 - 44 años', gender: 'Masculino', answers: Array(21).fill(1), score: 12 }, improvement: null }],
      participantCount: 1,
      measurementCount: 1,
    })
    await renderAdmin()
    await openTab('Evaluaciones')
    expect(screen.getByText('P007')).toBeDefined()
    expect(screen.queryByText('Ana Paz')).toBeNull()
    expect(screen.queryByText('ana@example.com')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }))
    expect(csv.downloadCsv).toHaveBeenCalledWith(expect.stringContaining('evaluaciones'), expect.stringContaining('P007,,1,sin_medicion_inicial'))
  })
})

describe('Admin · encuesta SUS', () => {
  it('reintenta con las mismas fechas y vuelve al resultado global al limpiar', async () => {
    await renderAdmin()
    await openTab('Encuesta SUS')
    expect(screen.getByText('No hay respuestas para este rango.')).toBeDefined()

    const from = screen.getByLabelText<HTMLInputElement>('Desde')
    const to = screen.getByLabelText<HTMLInputElement>('Hasta')
    fireEvent.change(from, { target: { value: '2026-09-02' } })
    await act(async () => {})
    fireEvent.change(to, { target: { value: '2026-09-01' } })
    expect(screen.getByRole('alert').textContent).toContain('La fecha inicial')
    expect(api.fetchSusResults).toHaveBeenCalledTimes(2)

    api.fetchSusResults.mockRejectedValueOnce(new Error('Sin conexión'))
    fireEvent.change(to, { target: { value: '2026-09-03' } })
    expect(screen.getByRole('status').textContent).toContain('Cargando respuestas SUS')
    await act(async () => {})
    expect(screen.getByRole('alert').textContent).toContain('No pudimos cargar')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await act(async () => {})
    expect(api.fetchSusResults).toHaveBeenLastCalledWith('2026-09-02', '2026-09-03')
    expect(screen.getByText('Participantes: 0 · Respuestas: 0')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
    await act(async () => {})
    expect(api.fetchSusResults).toHaveBeenLastCalledWith(undefined, undefined)
  })

  it('muestra respuestas y puntaje por seudónimo, y exporta la encuesta', async () => {
    api.fetchSusResults.mockResolvedValue({
      rows: [{ pseudonym: 'P009', department: null, version: 1, answers: [5, 1, 4, 2, 5, 1, 4, 2, 5, 1], score: 82.5 }],
      participantCount: 1,
      responseCount: 1,
    })
    await renderAdmin()
    await openTab('Encuesta SUS')
    expect(screen.getByText('P009')).toBeDefined()
    expect(screen.getByText('82.5')).toBeDefined()
    expect(screen.getByRole('columnheader', { name: 'P10' })).toBeDefined()
    expect(screen.getAllByRole('cell')).toHaveLength(13)
    expect(screen.queryByText('Ana Paz')).toBeNull()
    expect(screen.queryByText('ana@example.com')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }))
    expect(csv.downloadCsv).toHaveBeenCalledWith(expect.stringContaining('sus'), expect.stringContaining('P009,,1,82.5'))
  })
})
