import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import AuthLayout from '../components/AuthLayout'
import Field from '../components/Campo'
import {
  ApiError,
  changePendingEmail,
  resendConfirmation,
  type PendingRegistration,
} from '../lib/api'
import { isEcuadorianId, normalizeEcuadorianId } from '../lib/cedula'

const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface LocationState {
  email?: string
  emailSent?: boolean
}

function PendingEmailForm({ onSuccess, saving, onSaving }: {
  onSuccess: (result: PendingRegistration) => void
  saving: boolean
  onSaving: (saving: boolean) => void
}) {
  const [ecuadorianId, setEcuadorianId] = useState('')
  const [password, setPassword] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setError('')

    const cedula = normalizeEcuadorianId(ecuadorianId)
    if (!isEcuadorianId(cedula)) {
      setError('Ingresa una cédula ecuatoriana válida.')
      return
    }
    if (!password) {
      setError('Ingresa la contraseña que usaste al registrarte.')
      return
    }
    if (!EMAIL_FORMAT.test(newEmail.trim())) {
      setError('El correo nuevo no tiene un formato válido.')
      return
    }

    onSaving(true)
    try {
      onSuccess(await changePendingEmail({ cedula, password, newEmail: newEmail.trim() }))
    } catch (changeError) {
      setError(
        changeError instanceof ApiError
          ? changeError.message
          : 'No se pudo conectar con el servidor.',
      )
    } finally {
      setPassword('')
      onSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
      <p className="text-sm text-body">
        Usa la cédula y la contraseña que ingresaste al crear la cuenta.
      </p>
      <Field
        id="pending-cedula"
        label="Cédula"
        value={ecuadorianId}
        onChange={setEcuadorianId}
        inputMode="numeric"
        maxLength={10}
      />
      <Field
        id="pending-password"
        label="Contraseña de registro"
        type="password"
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        maxLength={128}
      />
      <Field
        id="pending-email"
        label="Correo nuevo"
        type="email"
        value={newEmail}
        onChange={setNewEmail}
        autoComplete="email"
        maxLength={120}
      />
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button
        type="submit"
        disabled={saving}
        className="h-11 w-full rounded-md bg-primary text-sm font-medium text-on-primary transition hover:bg-primary-active disabled:opacity-60"
      >
        {saving ? 'Guardando…' : 'Guardar correo nuevo'}
      </button>
    </form>
  )
}

function RevisaTuCorreo() {
  const location = useLocation()
  const navigate = useNavigate()
  const { email, emailSent } = (location.state as LocationState | null) ?? {}
  const [changingEmail, setChangingEmail] = useState(
    () => new URLSearchParams(location.search).get('cambiar') === '1',
  )
  const [savingEmail, setSavingEmail] = useState(false)

  const [sending, setSending] = useState(false)
  const [resent, setResent] = useState(false)
  const [error, setError] = useState('')

  // El enlace vencido también lleva aquí sin conocer el correo de la cuenta.
  const [manualEmail, setManualEmail] = useState('')
  const [manualError, setManualError] = useState('')

  function handleEmailChanged(result: PendingRegistration) {
    setChangingEmail(false)
    setResent(false)
    setError('')
    setManualError('')
    setManualEmail('')
    void navigate('/revisa-tu-correo', { replace: true, state: result })
  }

  async function handleResend() {
    if (!email) return
    setSending(true)
    setError('')

    try {
      await resendConfirmation(email)
      setResent(true)
    } catch (resendError) {
      setError(
        resendError instanceof ApiError
          ? resendError.message
          : 'No se pudo conectar con el servidor.',
      )
    } finally {
      setSending(false)
    }
  }

  async function handleManualSubmit(event: FormEvent) {
    event.preventDefault()
    setManualError('')

    if (!EMAIL_FORMAT.test(manualEmail)) {
      setManualError('El correo no tiene un formato válido.')
      return
    }

    setSending(true)

    try {
      await resendConfirmation(manualEmail)
      setResent(true)
    } catch (resendError) {
      // Igual que en OlvidePassword: un error real de red/servidor sí se
      // muestra, pero el mensaje de éxito nunca distingue si la cuenta
      // existe o ya está confirmada.
      setManualError(
        resendError instanceof ApiError
          ? resendError.message
          : 'No se pudo conectar con el servidor.',
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <AuthLayout
      folio="REGISTRO"
      titulo="Revisa tu correo"
      subtitulo={
        email
          ? `Correo del registro: ${email}.`
          : 'Confirma el correo que usaste para crear tu cuenta.'
      }
      pie={
        <div className="mt-6 space-y-2 text-base text-body">
          <p>
            <Link to="/login" className="font-medium text-link underline">
              Ya confirmé, ir a iniciar sesión
            </Link>
          </p>
          {(!email || changingEmail) && (
            <p>
              Si tu registro venció, puedes{' '}
              <Link to="/registro" className="font-medium text-link underline">
                volver a registrarte
              </Link>.
            </p>
          )}
        </div>
      }
    >
      {emailSent === false && !resent ? (
        <p role="alert" className="mt-6 text-base text-danger">
          No pudimos solicitar el envío. Puedes pedir otro enlace o cambiar el correo.
        </p>
      ) : (
        <p className="mt-6 text-base text-body">
          {emailSent === true && 'Solicitamos el envío de un enlace de confirmación. '}
          Cuando lo recibas, ábrelo para iniciar sesión. El enlace es válido hasta por 24 horas.
        </p>
      )}

      {!changingEmail && email && (
        <div className="mt-6">
          {resent ? (
            <p role="status" className="text-sm text-body">
              Si tu cuenta sigue pendiente, puedes recibir un nuevo enlace. Revisa tu bandeja y el correo no deseado.
            </p>
          ) : (
            <button
              type="button"
              onClick={handleResend}
              disabled={sending}
              className="text-sm font-medium text-link underline disabled:opacity-60"
            >
              {sending ? 'Enviando…' : '¿No te llegó? Reenviar'}
            </button>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      )}

      {!changingEmail && !email && (
        <div className="mt-6">
          {resent ? (
            <p role="status" className="text-sm text-body">
              Si ese correo tiene una cuenta pendiente de confirmar, puedes recibir un nuevo enlace. Revisa tu bandeja y el correo no deseado.
            </p>
          ) : (
            <form onSubmit={handleManualSubmit} className="space-y-4" noValidate>
              <Field
                id="email"
                label="Correo"
                type="email"
                value={manualEmail}
                onChange={setManualEmail}
                autoComplete="email"
                placeholder="tu@correo.com"
                maxLength={120}
              />

              {manualError && (
                <p role="alert" className="text-sm text-danger">
                  {manualError}
                </p>
              )}

              <button
                type="submit"
                disabled={sending}
                className="h-11 w-full rounded-md bg-primary text-sm font-medium text-on-primary transition hover:bg-primary-active disabled:opacity-60"
              >
                {sending ? 'Enviando…' : 'Reenviar enlace'}
              </button>
            </form>
          )}
        </div>
      )}
      <div className="mt-6">
        <button
          type="button"
          onClick={() => setChangingEmail((open) => !open)}
          aria-expanded={changingEmail}
          disabled={sending || savingEmail}
          className="text-sm font-medium text-link underline disabled:opacity-60"
        >
          {changingEmail ? 'Volver a las opciones de confirmación' : 'Cambiar correo'}
        </button>
        {changingEmail && (
          <PendingEmailForm
            onSuccess={handleEmailChanged}
            saving={savingEmail}
            onSaving={setSavingEmail}
          />
        )}
      </div>
    </AuthLayout>
  )
}

export default RevisaTuCorreo
