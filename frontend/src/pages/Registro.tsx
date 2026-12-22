import { Check, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import AuthLayout from "../components/AuthLayout";
import { DEPARTMENTS } from "../data/departments";
import Field from "../components/Campo";
import LoadingScreen from "../components/PantallaCarga";
import { useAuth } from "../context/AuthContext";
import { ApiError } from "../lib/api";
import { isEcuadorianId, normalizeEcuadorianId } from "../lib/cedula";
import { PASSWORD_POLICY } from "../lib/passwordPolicy";

function Registration() {
  const { isAuthenticated, loading, register } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [ecuadorianId, setEcuadorianId] = useState("");
  const [password, setPassword] = useState("");
  const [department, setDepartment] = useState("");
  const [departmentTouched, setDepartmentTouched] = useState(false);
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [error, setError] = useState("");
  const [registrationConflict, setRegistrationConflict] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [ecuadorianIdTouched, setEcuadorianIdTouched] = useState(false);

  const NAME_MIN = 2;
  const NAME_MAX = 50;
  const PASSWORD_MIN = 8;
  const shortName = name.length > 0 && name.length < NAME_MIN;
  const shortLastName = lastName.length > 0 && lastName.length < NAME_MIN;

  // Solo letras (con tildes y ñ) y espacios entre palabras, y ningún espacio
  // al principio, al final, ni dos seguidos: lo mismo que "María José" tiene
  // y "nombre " o "nombre  José" no.
  // Duplicado a propósito de `register.dto.ts` (NOMBRE_PATRON): es el mismo
  // caso que la cédula, no el del dominio del correo, aquí sí hace falta la
  // regla en el cliente para el error antes de enviar.
  const NAME_PATTERN = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?: [A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)*$/;
  const NAME_PATTERN_MESSAGE =
    "Solo se permiten letras y espacios entre palabras.";
  // En vivo y no al salir del campo: a diferencia de "muy corto", que se
  // resuelve solo con seguir escribiendo, y por eso sí espera al blur para no
  // regañar a medio nombre,, un número o símbolo no se arregla solo. Que siga
  // ahí una tecla más tarde no es información nueva; avisar de inmediato sí
  // lo es. Una sola letra ya cumple el patrón (son "una o más letras"), así
  // que esto no compite con el aviso de mínimo: nunca se disparan los dos a
  // la vez por el mismo motivo.
  const invalidNamePattern = name.length > 0 && !NAME_PATTERN.test(name);
  const invalidLastNamePattern =
    lastName.length > 0 && !NAME_PATTERN.test(lastName);
  // Cerca del límite y no siempre: un contador pegado a un campo que recién
  // empieza a llenarse es ruido que nadie necesita todavía.
  const nameCounter =
    name.length >= NAME_MAX - 10 ? `${name.length}/${NAME_MAX}` : undefined;
  const lastNameCounter =
    lastName.length >= NAME_MAX - 10
      ? `${lastName.length}/${NAME_MAX}`
      : undefined;

  const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const emailFormatIsValid = EMAIL_FORMAT.test(email.trim());
  const emailError =
    emailTouched && email.length > 0 && !emailFormatIsValid
      ? "El correo no tiene un formato válido."
      : undefined;
  const departmentError =
    departmentTouched && !department
      ? "Elige el departamento al que perteneces."
      : undefined;

  // Misma política que `register.dto.ts`: 8 caracteres, una mayúscula, un
  // número y un carácter especial. Se repite para el indicador de fortaleza
  // mientras la persona escribe.
  const invalidPassword =
    passwordTouched && password.length > 0 && !PASSWORD_POLICY.test(password);

  // Cuenta criterios cumplidos y no todo-o-nada: alguien que ya puso
  // mayúscula y número pero le falta el símbolo está más cerca de una buena
  // contraseña que alguien que recién empezó a escribir, y verlo moverse un
  // paso a la vez anima a completarla en vez de rendirse en el primer intento.
  const passwordRequirements = [
    { label: "8 o más caracteres", complete: password.length >= PASSWORD_MIN },
    { label: "Una letra mayúscula", complete: /[A-Z]/.test(password) },
    { label: "Un número", complete: /\d/.test(password) },
    { label: "Un carácter especial", complete: /[^A-Za-z0-9]/.test(password) },
  ];
  const criteriaPassword = passwordRequirements.filter(
    ({ complete }) => complete,
  ).length;
  const passwordStrength =
    password.length === 0
      ? null
      : criteriaPassword <= 2
        ? { texto: "Débil", clase: "text-danger" }
        : criteriaPassword === 3
          ? { texto: "Media", clase: "text-warning" }
          : { texto: "Fuerte", clase: "text-success-ink" };

  // Mismo criterio que el correo: mientras la escribe no se la marca (cada
  // tecla sería un reproche), pero al salir del campo o al enviar el aviso
  // aparece debajo de ella. Con 10 dígitos o más ya no hay nada que esperar,
  // así que ahí se avisa en vivo.
  const normalizedEcuadorianId = normalizeEcuadorianId(ecuadorianId);
  const ecuadorianIdError = (() => {
    const length = normalizedEcuadorianId.length;
    if (length === 0) {
      return ecuadorianIdTouched ? "Ingresa tu número de cédula." : undefined;
    }
    if (!/^\d+$/.test(normalizedEcuadorianId) || length > 10) {
      return "La cédula tiene 10 dígitos, solo números.";
    }
    if (length < 10) {
      return ecuadorianIdTouched
        ? "La cédula tiene 10 dígitos, solo números."
        : undefined;
    }
    return isEcuadorianId(normalizedEcuadorianId)
      ? undefined
      : "Ese número de cédula no es válido.";
  })();

  if (loading) {
    return <LoadingScreen />;
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setRegistrationConflict(false);

    // El backend valida igual; esto solo evita un viaje al servidor. El aviso
    // sale debajo del campo, no en el mensaje general junto al botón.
    if (!isEcuadorianId(normalizedEcuadorianId)) {
      setEcuadorianIdTouched(true);
      document.getElementById("cedula")?.focus();
      return;
    }

    if (name.length < NAME_MIN || lastName.length < NAME_MIN) {
      setError(
        `El nombre y el apellido deben tener al menos ${NAME_MIN} caracteres.`,
      );
      return;
    }

    if (!NAME_PATTERN.test(name) || !NAME_PATTERN.test(lastName)) {
      setError(
        `El nombre y el apellido solo pueden tener letras y espacios entre palabras.`,
      );
      return;
    }

    if (!emailFormatIsValid) {
      setEmailTouched(true);
      document.getElementById("email")?.focus();
      return;
    }

    if (!department) {
      setDepartmentTouched(true);
      document.getElementById("departamento")?.focus();
      return;
    }

    if (!PASSWORD_POLICY.test(password)) {
      setPasswordTouched(true);
      setError(
        `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres, una mayúscula, un número y un carácter especial.`,
      );
      return;
    }

    if (!acceptedPolicy) {
      setError(
        "Debes aceptar los términos de uso y la política de datos para continuar",
      );
      return;
    }

    setSubmitting(true);

    try {
      const { email: pendingEmail, emailSent } = await register({
        nombre: name,
        apellido: lastName,
        email,
        cedula: normalizedEcuadorianId,
        password,
        department,
      });
      void navigate("/revisa-tu-correo", { state: { email: pendingEmail, emailSent } });
    } catch (submitError) {
      setError((submitError as Error).message);
      setRegistrationConflict(submitError instanceof ApiError && submitError.status === 409);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      folio="REGISTRO"
      titulo="Crear cuenta"
      subtitulo="Crea tu cuenta y descubre tus resultados."
      pie={
        <p className="mt-6 text-base text-body">
          ¿Ya tienes cuenta?{" "}
          <Link to="/login" className="font-medium text-link underline">
            Entrar
          </Link>
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field
            id="nombre"
            label="Nombre"
            value={name}
            onChange={setName}
            autoComplete="given-name"
            placeholder="María"
            maxLength={NAME_MAX}
            ayuda={nameCounter}
            error={
              shortName
                ? `Debe tener al menos ${NAME_MIN} caracteres.`
                : invalidNamePattern
                  ? NAME_PATTERN_MESSAGE
                  : undefined
            }
          />
          <Field
            id="apellido"
            label="Apellido"
            value={lastName}
            onChange={setLastName}
            autoComplete="family-name"
            placeholder="Pérez"
            maxLength={NAME_MAX}
            ayuda={lastNameCounter}
            error={
              shortLastName
                ? `Debe tener al menos ${NAME_MIN} caracteres.`
                : invalidLastNamePattern
                  ? NAME_PATTERN_MESSAGE
                  : undefined
            }
          />
        </div>
        <Field
          id="cedula"
          label="Cédula"
          value={ecuadorianId}
          onChange={setEcuadorianId}
          onBlur={() => setEcuadorianIdTouched(true)}
          inputMode="numeric"
          autoComplete="off"
          placeholder="1710034065"
          maxLength={13}
          error={ecuadorianIdError}
        />
        <Field
          id="email"
          label="Correo"
          type="email"
          value={email}
          onChange={setEmail}
          onBlur={() => setEmailTouched(true)}
          autoComplete="email"
          placeholder="tu@correo.com"
          maxLength={120}
          error={emailError}
        />
        <div>
          <label htmlFor="departamento" className="block text-sm font-medium text-ink">
            Departamento
          </label>
          <select
            id="departamento"
            name="departamento"
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            onBlur={() => setDepartmentTouched(true)}
            required
            aria-invalid={departmentError ? true : undefined}
            aria-describedby={departmentError ? "departamento-error" : undefined}
            className={`mt-1.5 h-11 w-full rounded-md border bg-surface px-4 text-base text-ink focus:outline-none focus:ring-1 ${
              departmentError
                ? "border-danger focus:border-danger focus:ring-danger"
                : "border-border-control focus:border-ink focus:ring-ink"
            }`}
          >
            <option value="" disabled>
              Elige tu departamento
            </option>
            {DEPARTMENTS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          {departmentError && (
            <p id="departamento-error" role="alert" className="mt-1 text-sm text-danger">
              {departmentError}
            </p>
          )}
        </div>
        <div>
          <Field
            id="password"
            label="Contraseña"
            type="password"
            value={password}
            onChange={setPassword}
            onBlur={() => setPasswordTouched(true)}
            autoComplete="new-password"
            maxLength={128}
            ayuda={`Al menos ${PASSWORD_MIN} caracteres, una mayúscula, un número y un carácter especial.`}
            error={
              invalidPassword
                ? `No cumple los requisitos: al menos ${PASSWORD_MIN} caracteres, una mayúscula, un número y un carácter especial.`
                : undefined
            }
          />
          {/* La lista y la barra responden a cada tecla: la persona sabe qué
              falta sin tener que descifrar un mensaje genérico. */}
          {passwordStrength && (
            <div className="mt-2" aria-live="polite">
              <p className={`text-sm font-semibold ${passwordStrength.clase}`}>
                Fortaleza de la contraseña: {passwordStrength.texto}
              </p>
              <div
                className="mt-1.5 grid grid-cols-4 gap-1"
                aria-label={`Fortaleza de la contraseña: ${passwordStrength.texto}`}
              >
                {passwordRequirements.map(({ label, complete }) => (
                  <span
                    key={label}
                    className={`h-1.5 rounded-full ${complete ? "bg-success-ink" : "bg-border-control"}`}
                  />
                ))}
              </div>
              <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-body">
                {passwordRequirements.map(({ label, complete }) => (
                  <li
                    key={label}
                    data-status={complete ? "cumple" : "pendiente"}
                    className={`flex items-center gap-1.5 ${complete ? "text-success-ink" : "text-muted"}`}
                  >
                    {complete ? (
                      <Check aria-hidden="true" size={14} />
                    ) : (
                      <X aria-hidden="true" size={14} />
                    )}
                    {label}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex min-h-11 items-center gap-3">
          <input
            id="acceptPolicy"
            type="checkbox"
            checked={acceptedPolicy}
            onChange={(e) => setAcceptedPolicy(e.target.checked)}
            className="size-5 shrink-0 rounded border-border-control bg-surface accent-primary"
          />
          <label
            htmlFor="acceptPolicy"
            className="text-base leading-5 text-body"
          >
            Acepto{" "}
            <a
              href="/terminos"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-link underline hover:text-link-active"
            >
              términos de uso
            </a>{" "}
            y{" "}
            <a
              href="/politica-de-datos"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-link underline hover:text-link-active"
            >
              política de datos
            </a>
          </label>
        </div>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        {registrationConflict && (
          <Link to="/revisa-tu-correo?cambiar=1" className="text-sm font-medium text-link underline">
            Cambiar el correo de un registro pendiente
          </Link>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="h-11 w-full rounded-md bg-primary text-sm font-medium text-on-primary transition hover:bg-primary-active disabled:opacity-60"
        >
          {submitting ? "Creando…" : "Crear cuenta"}
        </button>
      </form>
    </AuthLayout>
  );
}

export default Registration;
