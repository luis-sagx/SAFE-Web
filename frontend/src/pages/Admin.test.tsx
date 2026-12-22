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
