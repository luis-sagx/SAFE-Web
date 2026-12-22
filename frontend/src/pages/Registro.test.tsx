import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Registration from './Registro'
import { ApiError } from '../lib/api'

const { useAuthMock, navigateMock } = vi.hoisted(() => ({
  useAuthMock: vi.fn(),
  navigateMock: vi.fn(),
}))

vi.mock('../context/AuthContext', () => ({
  useAuth: useAuthMock,
}))

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router')
  return { ...actual, useNavigate: () => navigateMock }
})

function fillValidForm(email = 'ana@espe.edu.ec', department = 'Biblioteca') {
  fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Ana' } })
  fireEvent.change(screen.getByLabelText('Apellido'), { target: { value: 'Pérez' } })
  fireEvent.change(screen.getByLabelText('Cédula'), { target: { value: '1710034065' } })
  fireEvent.change(screen.getByLabelText('Correo'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('Departamento'), { target: { value: department } })
  fireEvent.change(screen.getByLabelText('Contraseña'), {
    target: { value: 'ClaveSegura123!' },
  })
  fireEvent.click(screen.getByLabelText(/acepto/i))
}

describe('Registro', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('envía el departamento elegido', () => {
    const register = vi.fn().mockResolvedValue({ email: 'ana@espe.edu.ec', emailSent: true })
    useAuthMock.mockReturnValue({ isAuthenticated: false, loading: false, register })
    render(
      <BrowserRouter>
        <Registration />
      </BrowserRouter>,
    )

    fillValidForm('ana@espe.edu.ec', 'Bienestar Estudiantil')
    fireEvent.click(screen.getByRole('button', { name: /crear cuenta/i }))

    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ department: 'Bienestar Estudiantil' }),
    )
  })

  it('sin departamento no envía y avisa debajo del campo', () => {
    const register = vi.fn()
    useAuthMock.mockReturnValue({ isAuthenticated: false, loading: false, register })
    render(
      <BrowserRouter>
        <Registration />
      </BrowserRouter>,
    )

    fillValidForm('ana@espe.edu.ec', '')
    fireEvent.click(screen.getByRole('button', { name: /crear cuenta/i }))

    expect(register).not.toHaveBeenCalled()
    expect(screen.getByText('Elige el departamento al que perteneces.')).toBeDefined()
  })

  it('tras registrarse, navega a /revisa-tu-correo con el correo en el state', async () => {
    const email = 'ana@miempresa.com'
    const register = vi.fn().mockResolvedValue({ email, emailSent: false })
    useAuthMock.mockReturnValue({
      isAuthenticated: false,
      loading: false,
      register,
    })

    render(
      <BrowserRouter>
        <Registration />
      </BrowserRouter>,
    )

    fillValidForm(email)
    fireEvent.blur(screen.getByLabelText('Correo'))
    fireEvent.click(screen.getByRole('button', { name: /crear cuenta/i }))

    expect(register).toHaveBeenCalledWith(expect.objectContaining({ email }))
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith('/revisa-tu-correo', {
        state: { email, emailSent: false },
      }),
    )
  })

  it('ofrece corregir el correo cuando el registro devuelve un duplicado', async () => {
    const register = vi.fn().mockRejectedValue(new ApiError('Ya existe un registro.', 409))
    useAuthMock.mockReturnValue({ isAuthenticated: false, loading: false, register })

    render(<BrowserRouter><Registration /></BrowserRouter>)
    fillValidForm()
    fireEvent.click(screen.getByRole('button', { name: /crear cuenta/i }))

    const link = await screen.findByRole('link', { name: /cambiar el correo de un registro pendiente/i })
    expect(link.getAttribute('href')).toBe('/revisa-tu-correo?cambiar=1')
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('muestra el rechazo del servidor para un correo temporal', async () => {
    const email = 'ana@mailinator.com'
    const message = 'Este correo es temporal. Usa un correo personal, laboral o institucional.'
    const register = vi.fn().mockRejectedValue(new Error(message))
    useAuthMock.mockReturnValue({
      isAuthenticated: false,
      loading: false,
      register,
    })

    render(
      <BrowserRouter>
        <Registration />
      </BrowserRouter>,
    )

    fillValidForm(email)
    fireEvent.click(screen.getByRole('button', { name: /crear cuenta/i }))

    expect(register).toHaveBeenCalledWith(expect.objectContaining({ email }))
    expect(await screen.findByText(message)).toBeDefined()
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('rechaza un correo con formato inválido', () => {
    const register = vi.fn()
    useAuthMock.mockReturnValue({
      isAuthenticated: false,
      loading: false,
      register,
    })

    render(
      <BrowserRouter>
        <Registration />
      </BrowserRouter>,
    )

    fillValidForm()
    fireEvent.change(screen.getByLabelText('Correo'), {
      target: { value: 'ana@' },
    })
    fireEvent.click(screen.getByRole('button', { name: /crear cuenta/i }))

    expect(screen.getByText('El correo no tiene un formato válido.')).toBeDefined()
    expect(register).not.toHaveBeenCalled()
  })

  it('si register falla, muestra el error y no navega', async () => {
    const register = vi.fn().mockRejectedValue(new Error('Ya existe una cuenta con esos datos.'))
    useAuthMock.mockReturnValue({
      isAuthenticated: false,
      loading: false,
      register,
    })

    render(
      <BrowserRouter>
        <Registration />
      </BrowserRouter>,
    )

    fillValidForm()
    fireEvent.click(screen.getByRole('button', { name: /crear cuenta/i }))

    await waitFor(() =>
      expect(screen.getByText('Ya existe una cuenta con esos datos.')).toBeDefined(),
    )
    expect(navigateMock).not.toHaveBeenCalled()
  })
})
