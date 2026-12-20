import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RevisaTuCorreo from './RevisaTuCorreo'
import * as api from '../lib/api'

function renderWithState(email?: string, emailSent?: boolean, search = '') {
  return render(
    <MemoryRouter
      initialEntries={[{ pathname: '/revisa-tu-correo', search, state: email ? { email, emailSent } : undefined }]}
    >
      <Routes>
        <Route path="/revisa-tu-correo" element={<RevisaTuCorreo />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('RevisaTuCorreo', () => {
  afterEach(() => vi.restoreAllMocks())

  it('muestra el correo del registro pendiente', () => {
    renderWithState('ana@correo.com')
    expect(screen.getByText(/ana@correo\.com/)).toBeDefined()
  })

  it('sin correo en el estado (entrada directa), muestra un mensaje genérico sin reventar', () => {
    renderWithState(undefined)
    expect(screen.getByText(/revisa tu correo/i)).toBeDefined()
  })

  it('el botón de reenviar llama a resendConfirmation con el correo', async () => {
    const resendConfirmation = vi.spyOn(api, 'resendConfirmation').mockResolvedValue(null)
    renderWithState('ana@correo.com')

    fireEvent.click(screen.getByRole('button', { name: /reenviar/i }))

    await waitFor(() => expect(resendConfirmation).toHaveBeenCalledWith('ana@correo.com'))
  })

  // Sin `state.email` (recarga, entrada directa a la URL, o el enlace
  // "Pedir un enlace nuevo" de ConfirmarCorreo): tiene que existir un
  // formulario con el que pedir el reenvío, o una cuenta con el link vencido
  // queda bloqueada para siempre (issue de la revisión final).
  it('sin correo en el estado, muestra un formulario que llama a resendConfirmation', async () => {
    const resendConfirmation = vi.spyOn(api, 'resendConfirmation').mockResolvedValue(null)
    renderWithState(undefined)

    fireEvent.change(screen.getByLabelText(/correo/i), {
      target: { value: 'ana@correo.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: /reenviar enlace/i }))

    await waitFor(() => expect(resendConfirmation).toHaveBeenCalledWith('ana@correo.com'))
    expect(screen.getByText(/si ese correo tiene una cuenta/i)).toBeDefined()
  })

  it('sin correo en el estado, un formato inválido no llama a resendConfirmation', () => {
    const resendConfirmation = vi.spyOn(api, 'resendConfirmation').mockResolvedValue(null)
    renderWithState(undefined)

    fireEvent.change(screen.getByLabelText(/correo/i), { target: { value: 'no-es-un-correo' } })
    fireEvent.click(screen.getByRole('button', { name: /reenviar enlace/i }))

    expect(resendConfirmation).not.toHaveBeenCalled()
    expect(screen.getByText(/formato válido/i)).toBeDefined()
  })

  it('muestra el fallo de envío y deja abrir el formulario de corrección', () => {
    renderWithState('ana@correo.com', false)

    expect(screen.getByRole('alert').textContent).toMatch(/no pudimos solicitar el envío/i)
    fireEvent.click(screen.getByRole('button', { name: /cambiar correo/i }))
    expect(screen.getByLabelText('Correo nuevo')).toBeDefined()
  })

  it('permite corregir desde un enlace directo y reenviar al correo nuevo', async () => {
    const newEmail = 'ana@empresa.com'
    const changePendingEmail = vi.spyOn(api, 'changePendingEmail').mockResolvedValue({ email: newEmail, emailSent: true })
    const resendConfirmation = vi.spyOn(api, 'resendConfirmation').mockResolvedValue(null)
    renderWithState(undefined, undefined, '?cambiar=1')

    fireEvent.change(screen.getByLabelText('Cédula'), { target: { value: '1710034065' } })
    fireEvent.change(screen.getByLabelText('Contraseña de registro'), { target: { value: 'ClaveSegura123!' } })
    fireEvent.change(screen.getByLabelText('Correo nuevo'), { target: { value: newEmail } })
    fireEvent.click(screen.getByRole('button', { name: /guardar correo nuevo/i }))

    await screen.findByText(/ana@empresa\.com/)
    expect(changePendingEmail).toHaveBeenCalledWith({ cedula: '1710034065', password: 'ClaveSegura123!', newEmail })
    expect(screen.queryByLabelText('Contraseña de registro')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /reenviar/i }))
    await waitFor(() => expect(resendConfirmation).toHaveBeenCalledWith(newEmail))
  })
})
