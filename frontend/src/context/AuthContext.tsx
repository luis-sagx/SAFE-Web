import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import InactivityDialog from '../components/InactivityDialog'
import { isInactivityExpired, recordActivity, useInactivityLogout } from '../hooks/useInactivityLogout'
import * as api from '../lib/api'
import type { Credentials, Participant, PendingRegistration } from '../lib/api'

interface AuthValue {
  participant: Participant | null
  loading: boolean
  isAuthenticated: boolean
  /** ADMIN gestiona cuentas y ve resultados; no hace escenarios. */
  isAdmin: boolean
  login: (email: string, password: string) => Promise<Participant>
  /** Confirma el correo con el token del enlace y deja la sesión iniciada. */
  confirmEmail: (token: string) => Promise<Participant>
  register: (credentials: Credentials) => Promise<PendingRegistration>
  logout: () => void
  /** true: la bienvenida no vuelve a aparecer sola. false: reactivarla. */
  marcarOnboardingVisto: (seen: boolean) => Promise<void>
  /** Ya se pasó por la bienvenida en esta sesión: deja salir aunque el
   *  participante haya pedido que vuelva a aparecer en el próximo ingreso. */
  onboardingDismissed: boolean
  displayName: string
  roleLabel: string
  initials: string
  correoSimulado: string
  /** Solo la parte de usuario, sin dominio: el dominio es lo que hay que
   *  aprender a mirar en este módulo. */
  usuarioSimulado: string
}

const AuthContext = createContext<AuthValue | undefined>(undefined)

function firstName(participant: Participant | null): string {
  return participant?.nombre?.trim().split(/\s+/)[0] ?? ''
}

// Dominio inventado, para distinguir de un vistazo el ejercicio de la bandeja real.
const SIMULATED_DOMAIN = 'safeweb.com'

// Deja solo letras sin tilde: "sebastián" o "peña" no sobreviven a un buzón real.
function normalize(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

// Si la cuenta no tiene nombre (ya anonimizada), cae a "participante" para no quedar vacía.
function getSimulatedUser(participant: Participant | null): string {
  const name = normalize(participant?.nombre?.trim().split(/\s+/)[0])
  const lastName = normalize(participant?.apellido?.trim().split(/\s+/)[0])

  return `${name}${lastName}` || 'participante'
}

// Si falta el apellido (cuenta anonimizada), cae a las dos primeras palabras del nombre.
function initialsOf(participant: Participant | null): string {
  const name = participant?.nombre?.trim().split(/\s+/) ?? []
  const lastName = participant?.apellido?.trim().split(/\s+/) ?? []

  const parts = lastName.length > 0 ? [name[0], lastName[0]] : name.slice(0, 2)
  const letters = parts.map((part) => part?.[0]?.toUpperCase() ?? '').join('')

  return letters || 'TU'
}

const INACTIVITY_TOAST_ID = 'session-inactive'
const RESTORE_TOAST_ID = 'session-restore-failed'

// Sin duración: quien se ausentó tiene que encontrarlo al volver.
function notifyInactivity(): void {
  toast.info('Tu sesión se cerró por inactividad.', {
    id: INACTIVITY_TOAST_ID,
    description: 'Pasaron 15 minutos sin actividad. Vuelve a entrar para continuar.',
    duration: Infinity,
  })
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [participant, setParticipant] = useState<Participant | null>(null)
  const [loading, setLoading] = useState(() => Boolean(api.getToken()) || api.canRestoreSession())
  const [onboardingDismissed, setOnboardingDismissed] = useState(false)
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const observedMarker = useRef(api.getSessionMarker())

  const logout = useCallback(() => {
    api.forgetSession()
    observedMarker.current = api.getSessionMarker()
    // La sesión se cierra localmente aunque falle la eliminación de la cookie.
    void api.logout().catch(() => {})
    setParticipant(null)
    setOnboardingDismissed(false)
    toast.dismiss(RESTORE_TOAST_ID)
    setLoading(false)
  }, [])

  const logoutByInactivity = useCallback(() => {
    logout()
    notifyInactivity()
  }, [logout])

  useEffect(() => {
    const synchronize = (event: StorageEvent) => {
      if (event.key !== api.SESSION_MARKER_KEY && event.key !== null) return
      const marker = api.getSessionMarker()
      if (marker === observedMarker.current) return
      observedMarker.current = marker
      api.setToken(null)
      setParticipant(null)
      setOnboardingDismissed(false)
      toast.dismiss(RESTORE_TOAST_ID)
      setLoading(api.canRestoreSession())
      setRestoreAttempt((attempt) => attempt + 1)
    }
    window.addEventListener('storage', synchronize)
    return () => window.removeEventListener('storage', synchronize)
  }, [])

  useEffect(() => {
    api.migrateLegacySession()
    const marker = api.getSessionMarker()
    observedMarker.current = marker
    const existingToken = api.getToken()
    if (!existingToken && !api.canRestoreSession()) {
      setLoading(false)
      return
    }

    if (isInactivityExpired()) {
      logoutByInactivity()
      return
    }

    let cancelled = false
    const isCurrent = () => !cancelled && marker === api.getSessionMarker()
    const restore = existingToken
      ? api.fetchMe()
      : api.restoreSession().then((session) => session?.participant ?? null)
    restore
      .then((me) => {
        if (!isCurrent()) return
        if (isInactivityExpired()) {
          logoutByInactivity()
          return
        }
        setParticipant(me)
        setLoading(false)
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return
        if (error instanceof api.ApiError && error.status === 401) {
          api.forgetSession()
          observedMarker.current = api.getSessionMarker()
          setLoading(false)
        } else if (!existingToken) {
          toast.error('No pudimos recuperar tu sesión.', {
            id: RESTORE_TOAST_ID,
            duration: Infinity,
            dismissible: false,
            action: { label: 'Reintentar', onClick: () => setRestoreAttempt((attempt) => attempt + 1) },
            cancel: { label: 'Cerrar sesión', onClick: logout },
          })
        } else {
          api.setToken(null)
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [restoreAttempt, logout, logoutByInactivity])

  const startSession = useCallback((authenticate: () => Promise<api.Session>) => {
    const marker = api.getSessionMarker()
    const checkMarker = () => {
      if (marker !== api.getSessionMarker()) {
        throw new Error('La sesión cambió en otra pestaña. Vuelve a intentarlo.')
      }
    }
    return api.withSessionLock(async () => {
      checkMarker()
      const session = await authenticate()
      checkMarker()
      toast.dismiss(INACTIVITY_TOAST_ID)
      toast.dismiss(RESTORE_TOAST_ID)
      recordActivity()
      api.rememberSession(session)
      observedMarker.current = api.getSessionMarker()
      setParticipant(session.participant)
      setOnboardingDismissed(false)
      setLoading(false)
      return session.participant
    })
  }, [])

  const login = useCallback(
    (email: string, password: string) => startSession(() => api.login(email, password)),
    [startSession],
  )

  const confirmEmail = useCallback(
    (token: string) => startSession(() => api.confirmEmail(token)),
    [startSession],
  )

  // Ya no arma sesión: el registro exige confirmar el correo antes de poder
  // entrar. Quien llama (Registro.tsx) decide qué mostrar con el correo que
  // devuelve, no este contexto.
  const register = useCallback(async (credentials: Credentials) => {
    return api.register(credentials)
  }, [])

  const { secondsLeft, stayConnected } = useInactivityLogout(
    Boolean(participant),
    logoutByInactivity,
  )

  // Se marca "visto" para esta sesión sin importar el valor elegido: desmarcada
  // solo reactiva la bienvenida en el próximo ingreso, no en esta sesión.
  const markOnboardingAsSeen = useCallback(async (seen: boolean) => {
    const marker = api.getSessionMarker()
    const updated = await api.patchMe({ onboardingVisto: seen })
    if (marker !== api.getSessionMarker()) return
    setParticipant(updated)
    setOnboardingDismissed(true)
  }, [])

  const value = useMemo<AuthValue>(
    () => ({
      participant,
      loading,
      isAuthenticated: Boolean(participant),
      isAdmin: participant?.role === 'ADMIN',
      login,
      confirmEmail,
      register,
      logout,
      marcarOnboardingVisto: markOnboardingAsSeen,
      onboardingDismissed,
      displayName: firstName(participant),
      roleLabel: 'Participante',
      initials: initialsOf(participant),
      correoSimulado: `${getSimulatedUser(participant)}@${SIMULATED_DOMAIN}`,
      usuarioSimulado: getSimulatedUser(participant),
    }),
    [participant, loading, login, confirmEmail, register, logout, markOnboardingAsSeen, onboardingDismissed],
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
      {secondsLeft !== null && (
        <InactivityDialog secondsLeft={secondsLeft} onStay={stayConnected} />
      )}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext)

  if (context === undefined) {
    throw new Error('useAuth debe usarse dentro de <AuthProvider>')
  }

  return context
}
