import { useCallback, useEffect, useState, type SyntheticEvent } from "react";
import {
  ChevronRight,
  Download,
  KeyRound,
  Loader2,
  Plus,
  Copy,
  ShieldCheck,
  ShieldX,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import AssessmentResults from "../components/AssessmentResults";
import SusResults from "../components/SusResults";
import AppHeader from "../components/AppHeader";
import AdminDateRange from "../components/AdminDateRange";
import {
  hasInvalidDateRange,
  isWithinEcuadorDateRange,
  todayInEcuador,
} from "../lib/adminDateRange";
import ConfirmDialog, { type Confirmation } from "../components/ConfirmDialog";
import Modal from "../components/Modal";
import { getScenario, SECTIONS } from "../data/catalogo";
import {
  changeParticipantStatus,
  changeTrainerStatus,
  createTrainer,
  deleteParticipant,
  fetchParticipants,
  fetchResults,
  fetchTrainers,
  revokeCertificate,
  resetParticipantPassword,
  resetTrainerPassword,
  restoreCertificate,
  type AdminParticipant,
  type RunResult,
} from "../lib/api";
import { downloadCsv, resultsToCsv } from "../lib/resultsCsv";

type Tab = "participantes" | "testers" | "resultados" | "evaluaciones" | "sus";

function fullName(p: AdminParticipant): string {
  const parts = [p.nombre, p.apellido].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : "Sin nombre";
}

function date(iso: string): string {
  return new Date(iso).toLocaleDateString("es-EC", {
    timeZone: "America/Guayaquil",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/// Contraseña recién generada para un participante: se muestra una vez y el
/// supervisor la copia. El backend no la guarda en claro.
function PasswordBanner({
  password,
  onClose,
}: {
  password: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-hairline-strong bg-canvas-soft px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm text-body">
        <span>Contraseña nueva (cópiala ahora, no vuelve a mostrarse):</span>
        <code className="rounded bg-surface-strong px-1.5 py-0.5 font-mono text-ink">
          {password}
        </code>
        <button
          type="button"
          onClick={() => void copyPassword()}
          className="inline-flex items-center gap-1 rounded-md border border-hairline-strong bg-surface px-2 py-1 text-xs font-medium text-ink transition hover:bg-surface-strong"
        >
          <Copy aria-hidden className="size-3.5" strokeWidth={1.75} />
          {copied ? "Copiada" : "Copiar contraseña"}
        </button>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="text-sm font-medium text-link underline"
      >
        Ya la copié, ocultar contraseña
      </button>
    </div>
  );
}

function Participants() {
  const [list, setList] = useState<AdminParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [sortKey, setSortKey] = useState<"nombre" | "email" | "createdAt" | "activo" | "certificado">("nombre");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");

  const load = useCallback(() => {
    setLoading(true);
    fetchParticipants()
      .then(setList)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const sortedList = list.slice().sort((left, right) => {
    let comparison = 0;
    if (sortKey === "nombre") {
      comparison = fullName(left).localeCompare(fullName(right), "es", { sensitivity: "base" });
    } else if (sortKey === "email") {
      comparison = (left.email ?? "").localeCompare(right.email ?? "", "es", { sensitivity: "base" });
    } else if (sortKey === "createdAt") {
      comparison = Date.parse(left.createdAt) - Date.parse(right.createdAt);
    } else if (sortKey === "activo") {
      comparison = Number(left.activo) - Number(right.activo);
    } else {
      const certificateState = (participant: AdminParticipant) =>
        !participant.certificado ? 0 : participant.certificado.revocadoAt ? 1 : 2;
      comparison = certificateState(left) - certificateState(right);
    }
    return sortDirection === "asc" ? comparison : -comparison;
  });

  function sortBy(key: typeof sortKey) {
    if (key === sortKey) {
      setSortDirection((direction) => direction === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
  }

  function sortHeading(label: string, key: typeof sortKey) {
    const active = sortKey === key;
    const directionLabel = sortDirection === "asc" ? "ascendente" : "descendente";
    return (
      <button
        type="button"
        onClick={() => sortBy(key)}
        aria-label={`Ordenar por ${label}${active ? `, ${directionLabel}` : ""}`}
        className="inline-flex items-center gap-1 font-semibold hover:text-ink"
      >
        {label}
        <span aria-hidden="true">{active ? sortDirection === "asc" ? "↑" : "↓" : "↕"}</span>
      </button>
    );
  }

  // Toda acción sobre un participante pasa por el modal de confirmación.
  const toggleStatus = (p: AdminParticipant) =>
    setConfirmation({
      titulo: p.activo ? "¿Desactivar esta cuenta?" : "¿Activar esta cuenta?",
      mensaje: p.activo
        ? `${fullName(p)} no podrá iniciar sesión hasta que la reactives.`
        : `${fullName(p)} podrá volver a iniciar sesión.`,
      etiqueta: p.activo ? "Sí, desactivar" : "Sí, activar",
      Icono: p.activo ? UserX : UserCheck,
      accion: async () => {
        const updated = await changeParticipantStatus(p.id, !p.activo);
        setList((prev) =>
          prev.map((x) =>
            x.id === p.id ? { ...updated, certificado: x.certificado } : x,
          ),
        );
      },
    });

  const reset = (p: AdminParticipant) =>
    setConfirmation({
      titulo: "¿Restablecer la contraseña?",
      mensaje: `Se generará una contraseña nueva para ${fullName(p)} y la actual dejará de funcionar.`,
      etiqueta: "Sí, restablecer",
      Icono: KeyRound,
      accion: async () => {
        const { password } = await resetParticipantPassword(p.id);
        setNewPassword(password);
      },
    });

  const removeParticipant = (p: AdminParticipant) =>
    setConfirmation({
      titulo: "¿Eliminar esta cuenta?",
      mensaje: `Se borrará la cuenta de ${fullName(p)}. Esta acción no se puede deshacer.`,
      etiqueta: "Sí, eliminar",
      Icono: Trash2,
      peligro: true,
      accion: async () => {
        await deleteParticipant(p.id);
        setList((prev) => prev.filter((x) => x.id !== p.id));
      },
    });

  const toggleCertificateStatus = (p: AdminParticipant) => {
    if (!p.certificado) return;
    const certificateId = p.certificado.id;
    const restoring = Boolean(p.certificado.revocadoAt);
    setConfirmation({
      titulo: restoring ? "¿Restaurar este certificado?" : "¿Revocar este certificado?",
      mensaje: restoring
        ? `El certificado de ${fullName(p)} volverá a ser válido y podrá descargarse con su fecha original.`
        : `El certificado de ${fullName(p)} dejará de ser válido y no podrá descargarse.`,
      etiqueta: restoring ? "Sí, restaurar" : "Sí, revocar",
      Icono: restoring ? ShieldCheck : ShieldX,
      peligro: !restoring,
      accion: async () => {
        const changeStatus = restoring ? restoreCertificate : revokeCertificate;
        await changeStatus(certificateId);
        setList((prev) =>
          prev.map((participant) =>
            participant.certificado?.id === certificateId
              ? {
                  ...participant,
                  certificado: {
                    ...participant.certificado,
                    revocadoAt: restoring ? null : new Date().toISOString(),
                  },
                }
              : participant,
          ),
        );
      },
    });
  };

  if (loading) {
    return (
      <p role="status" className="flex items-center gap-2 text-base text-muted">
        <Loader2
          aria-hidden
          className="size-4 animate-spin motion-reduce:animate-none"
        />
        Cargando participantes…
      </p>
    );
  }

  return (
    <div>
      {newPassword && (
        <PasswordBanner
          password={newPassword}
          onClose={() => setNewPassword("")}
        />
      )}
      {error && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      )}

      {list.length === 0 ? (
        <p className="text-base text-muted">
          Todavía no hay participantes registrados.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-hairline-strong">
          <table className="w-full min-w-[1000px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-hairline bg-canvas-soft text-muted">
                <th aria-sort={sortKey === "nombre" ? sortDirection === "asc" ? "ascending" : "descending" : "none"} className="px-4 py-3">{sortHeading("Nombre", "nombre")}</th>
                <th aria-sort={sortKey === "email" ? sortDirection === "asc" ? "ascending" : "descending" : "none"} className="px-4 py-3">{sortHeading("Correo", "email")}</th>
                <th aria-sort={sortKey === "createdAt" ? sortDirection === "asc" ? "ascending" : "descending" : "none"} className="px-4 py-3">{sortHeading("Fecha de alta", "createdAt")}</th>
                <th aria-sort={sortKey === "activo" ? sortDirection === "asc" ? "ascending" : "descending" : "none"} className="px-4 py-3">{sortHeading("Estado", "activo")}</th>
                <th aria-sort={sortKey === "certificado" ? sortDirection === "asc" ? "ascending" : "descending" : "none"} className="px-4 py-3">{sortHeading("Certificado", "certificado")}</th>
                <th className="px-4 py-3 text-right font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {sortedList.map((p) => (
                <tr
                  key={p.id}
                  className="border-b border-hairline last:border-0"
                >
                  <td className="px-4 py-3 text-ink">{fullName(p)}</td>
                  <td className="px-4 py-3 text-body">
                    {p.email ?? "Sin correo"}
                  </td>
                  <td className="px-4 py-3 text-body tabular-nums">{date(p.createdAt)}</td>
                  <td className="px-4 py-3">
                    <StatusPill active={p.activo} />
                  </td>
                  <td className="px-4 py-3">
                    {!p.certificado ? (
                      <span className="text-muted">Sin certificado</span>
                    ) : p.certificado.revocadoAt ? (
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1.5 text-muted">
                          <ShieldX aria-hidden className="size-4" />
                          Revocado
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleCertificateStatus(p)}
                          className="rounded-md border border-hairline-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink transition hover:bg-surface-strong"
                        >
                          Restaurar
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3">
                        <div>
                          <span className="inline-flex items-center gap-1.5 text-success-ink">
                            <ShieldCheck aria-hidden className="size-4" />
                            Vigente
                          </span>
                          <p className="text-xs text-muted">
                            Emitido el {date(p.certificado.emitidoAt)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleCertificateStatus(p)}
                          className="rounded-md border border-danger/30 bg-surface px-2.5 py-1 text-xs font-medium text-danger transition hover:bg-danger/10"
                        >
                          Revocar
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => toggleStatus(p)}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-hairline-strong bg-surface px-2.5 text-xs font-medium text-ink transition hover:bg-surface-strong"
                      >
                        {p.activo ? (
                          <UserX
                            aria-hidden
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <UserCheck
                            aria-hidden
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
                        )}
                        {p.activo ? "Desactivar" : "Activar"}
                      </button>
                      <button
                        type="button"
                        onClick={() => reset(p)}
                        title="Restablecer contraseña"
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-hairline-strong bg-surface px-2.5 text-xs font-medium text-ink transition hover:bg-surface-strong"
                      >
                        <KeyRound
                          aria-hidden
                          className="size-3.5"
                          strokeWidth={1.75}
                        />
                        Clave
                      </button>
                      <button
                        type="button"
                        onClick={() => removeParticipant(p)}
                        title="Eliminar cuenta"
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-danger/30 bg-surface px-2.5 text-xs font-medium text-danger transition hover:bg-danger/10"
                      >
                        <Trash2
                          aria-hidden
                          className="size-3.5"
                          strokeWidth={1.75}
                        />
                        Eliminar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {confirmation && (
        <ConfirmDialog
          confirmation={confirmation}
          onClose={() => setConfirmation(null)}
        />
      )}
    </div>
  );
}

const OUTCOME_LABEL: Record<string, string> = {
  CORRECTO: "Correcto",
  PARCIAL: "Parcial",
  INCORRECTO: "Incorrecto",
};

const INPUT_CLASS =
  "mt-1 block h-10 w-full rounded-md border border-hairline-strong bg-canvas px-3 text-ink";

const EMPTY_TESTER = { nombre: "", apellido: "", email: "" };

/// Formulario de alta dentro de un modal. Al crear, el mismo modal pasa a
/// mostrar la contraseña inicial, que solo se ve esa vez.
function CreateTesterModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [form, setForm] = useState(EMPTY_TESTER);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const created = await createTrainer(form);
      setPassword(created.password);
      onCreated();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (password) {
    return (
      <Modal titulo="Tester creado" onClose={onClose}>
        <p className="mt-2 text-sm text-body">
          Entrega esta contraseña inicial por un canal seguro.
        </p>
        <div className="mt-4">
          <PasswordBanner password={password} onClose={onClose} />
        </div>
      </Modal>
    );
  }

  return (
    <Modal titulo="Crear tester" onClose={onClose} busy={submitting}>
      <p className="mt-1 text-sm text-body">
        La contraseña inicial se muestra una sola vez para entregarla por un
        canal seguro.
      </p>
      <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        <label className="text-sm font-medium text-ink">
          <span>Nombre</span>
          <input
            required
            value={form.nombre}
            onChange={(e) => setForm({ ...form, nombre: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        <label className="text-sm font-medium text-ink">
          <span>Apellido</span>
          <input
            required
            value={form.apellido}
            onChange={(e) => setForm({ ...form, apellido: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        <label className="text-sm font-medium text-ink sm:col-span-2">
          <span>Correo</span>
          <input
            required
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-10 rounded-md border border-hairline-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-strong disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-10 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-on-primary transition hover:bg-primary-active disabled:opacity-60"
          >
            {submitting && (
              <Loader2
                aria-hidden
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            )}
            {submitting ? "Creando…" : "Crear tester"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function StatusPill({ active }: { active: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
        active
          ? "bg-success/10 text-success-ink"
          : "bg-surface-strong text-muted"
      }`}
    >
      <span
        aria-hidden
        className={`size-1.5 rounded-full ${active ? "bg-success" : "bg-muted"}`}
      />
      {active ? "Activa" : "Desactivada"}
    </span>
  );
}

const ROW_BUTTON_CLASS =
  "inline-flex h-8 items-center gap-1 rounded-md border border-hairline-strong bg-surface px-2.5 text-xs font-medium text-ink transition hover:bg-surface-strong";

/// Los testers son cuentas de prueba (rol TRAINER en el backend): recorren
/// los escenarios sin contar para el estudio.
function Testers() {
  const [list, setList] = useState<AdminParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    fetchTrainers()
      .then(setList)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const toggleStatus = (t: AdminParticipant) =>
    setConfirmation({
      titulo: t.activo ? "¿Desactivar este tester?" : "¿Activar este tester?",
      mensaje: t.activo
        ? `${fullName(t)} no podrá iniciar sesión hasta que lo reactives.`
        : `${fullName(t)} podrá volver a iniciar sesión.`,
      etiqueta: t.activo ? "Sí, desactivar" : "Sí, activar",
      Icono: t.activo ? UserX : UserCheck,
      accion: async () => {
        const updated = await changeTrainerStatus(t.id, !t.activo);
        setList((prev) => prev.map((x) => (x.id === t.id ? updated : x)));
      },
    });

  const reset = (t: AdminParticipant) =>
    setConfirmation({
      titulo: "¿Restablecer la contraseña?",
      mensaje: `Se generará una contraseña nueva para ${fullName(t)} y la actual dejará de funcionar.`,
      etiqueta: "Sí, restablecer",
      Icono: KeyRound,
      accion: async () => {
        const { password } = await resetTrainerPassword(t.id);
        setNewPassword(password);
      },
    });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-body">
          Cuentas para probar los escenarios. Sus corridas no cuentan para el
          estudio.
        </p>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-on-primary transition hover:bg-primary-active"
        >
          <Plus aria-hidden className="size-4" strokeWidth={2} />
          Crear tester
        </button>
      </div>

      {newPassword && (
        <PasswordBanner
          password={newPassword}
          onClose={() => setNewPassword("")}
        />
      )}
      {error && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      )}

      {loading && (
        <p
          role="status"
          className="flex items-center gap-2 text-base text-muted"
        >
          <Loader2
            aria-hidden
            className="size-4 animate-spin motion-reduce:animate-none"
          />
          Cargando testers…
        </p>
      )}
      {!loading && list.length === 0 && (
        <p className="text-base text-muted">Todavía no hay testers creados.</p>
      )}
      {!loading && list.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-hairline-strong">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-hairline bg-canvas-soft text-muted">
                <th className="px-4 py-3 font-semibold">Nombre</th>
                <th className="px-4 py-3 font-semibold">Correo</th>
                <th className="px-4 py-3 font-semibold">Estado</th>
                <th className="px-4 py-3 text-right font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr
                  key={t.id}
                  className="border-b border-hairline last:border-0"
                >
                  <td className="px-4 py-3 text-ink">{fullName(t)}</td>
                  <td className="px-4 py-3 text-body">
                    {t.email ?? "Sin correo"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusPill active={t.activo} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => toggleStatus(t)}
                        className={ROW_BUTTON_CLASS}
                      >
                        {t.activo ? (
                          <UserX
                            aria-hidden
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <UserCheck
                            aria-hidden
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
                        )}
                        {t.activo ? "Desactivar" : "Activar"}
                      </button>
                      <button
                        type="button"
                        onClick={() => reset(t)}
                        title="Restablecer contraseña"
                        className={ROW_BUTTON_CLASS}
                      >
                        <KeyRound
                          aria-hidden
                          className="size-3.5"
                          strokeWidth={1.75}
                        />
                        Clave
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <CreateTesterModal
          onClose={() => setCreating(false)}
          onCreated={load}
        />
      )}
      {confirmation && (
        <ConfirmDialog
          confirmation={confirmation}
          onClose={() => setConfirmation(null)}
        />
      )}
    </div>
  );
}

interface ParticipantGroup {
  seudonimo: string;
  runs: RunResult[];
  correct: number;
  averageScore: number;
  totalMs: number;
  lastFinishedAt: string;
}

/// Agrupa las corridas por seudónimo, en el orden P001, P002… El backend ya
/// las devuelve ordenadas por participante y fecha de término.
function groupByParticipant(rows: RunResult[]): ParticipantGroup[] {
  const groups = new Map<string, RunResult[]>();
  for (const r of rows) {
    groups.set(r.seudonimo, [...(groups.get(r.seudonimo) ?? []), r]);
  }
  return [...groups].map(([seudonimo, runs]) => ({
    seudonimo,
    runs,
    correct: runs.filter((r) => r.outcome === "CORRECTO").length,
    averageScore: Math.round(
      runs.reduce((sum, r) => sum + r.score, 0) / runs.length,
    ),
    totalMs: runs.reduce((sum, r) => sum + r.durationMs, 0),
    lastFinishedAt: runs.reduce(
      (last, r) => (r.finishedAt > last ? r.finishedAt : last),
      "",
    ),
  }));
}

function minutes(ms: number): string {
  return `${Math.round(ms / 60000)} min`;
}

function Results() {
  const [rows, setRows] = useState<RunResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [module, setModule] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");

  useEffect(() => {
    fetchResults()
      .then(setRows)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <p role="status" className="flex items-center gap-2 text-base text-muted">
        <Loader2
          aria-hidden
          className="size-4 animate-spin motion-reduce:animate-none"
        />
        Cargando resultados…
      </p>
    );
  }
  if (error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  }
  const invalid = hasInvalidDateRange(desde, hasta);
  const visible = rows.filter((run) =>
    (!module || run.scenarioId.startsWith(`${module}/`)) &&
    (!desde && !hasta || isWithinEcuadorDateRange(run.finishedAt, desde, hasta))
  );
  const groups = groupByParticipant(visible);

  function exportCsv() {
    const suffix = module ? `-${module}` : "";
    downloadCsv(`resultados${suffix}-${todayInEcuador()}.csv`, resultsToCsv(visible));
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-body">Los resultados aparecen únicamente por seudónimo.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-muted">
            <span>Módulo</span>
            <select
              value={module}
              onChange={(e) => setModule(e.target.value)}
              className="mt-1 block h-9 rounded-md border border-hairline-strong bg-surface px-2 text-sm text-ink"
            >
              <option value="">Todos</option>
              {SECTIONS.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.titulo}
                </option>
              ))}
            </select>
          </label>
          <AdminDateRange
            desde={desde}
            hasta={hasta}
            onDesdeChange={setDesde}
            onHastaChange={setHasta}
            onClear={() => { setDesde(""); setHasta(""); }}
          />
          <button
            type="button"
            onClick={exportCsv}
            disabled={visible.length === 0 || invalid}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-hairline-strong bg-surface px-3 text-sm font-medium text-ink transition hover:bg-surface-strong disabled:opacity-50"
          >
            <Download aria-hidden className="size-4" strokeWidth={1.75} />
            Exportar CSV
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="text-base text-muted">No hay corridas para este rango.</p>
      ) : (
        <ul className="divide-y divide-hairline overflow-hidden rounded-lg border border-hairline-strong">
          {groups.map((g) => (
            <li key={g.seudonimo}>
              <details className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-6 gap-y-1 bg-surface px-4 py-3 text-sm hover:bg-canvas-soft">
                  <ChevronRight
                    aria-hidden
                    className="size-4 text-muted transition group-open:rotate-90 motion-reduce:transition-none"
                  />
                  <span className="w-16 font-semibold text-ink tabular-nums">
                    {g.seudonimo}
                  </span>
                  <span className="text-body tabular-nums">
                    {g.runs.length} corridas
                  </span>
                  <span className="text-body tabular-nums">
                    {g.correct}/{g.runs.length} correctas
                  </span>
                  <span className="text-body tabular-nums">
                    Puntaje medio {g.averageScore}
                  </span>
                  <span className="text-muted tabular-nums">
                    {minutes(g.totalMs)}
                  </span>
                  <span className="ml-auto text-muted tabular-nums">
                    Última: {date(g.lastFinishedAt)}
                  </span>
                </summary>
                <div className="overflow-x-auto border-t border-hairline">
                  <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-hairline bg-canvas-soft text-muted">
                        <th className="px-4 py-2 font-semibold">Escenario</th>
                        <th className="px-4 py-2 font-semibold">Ver.</th>
                        <th className="px-4 py-2 font-semibold">Resultado</th>
                        <th className="px-4 py-2 font-semibold">Puntaje</th>
                        <th className="px-4 py-2 font-semibold">Duración</th>
                        <th className="px-4 py-2 font-semibold">Terminó</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.runs.map((r) => (
                        <tr
                          key={`${r.scenarioId}-${r.finishedAt}`}
                          className="border-b border-hairline last:border-0"
                        >
                          <td className="px-4 py-2 text-body">
                            {getScenario(r.scenarioId)?.titulo ?? r.scenarioId}
                            <span className="block text-xs text-muted">
                              {r.scenarioId}
                            </span>
                          </td>
                          <td className="px-4 py-2 text-muted tabular-nums">
                            {r.version}
                          </td>
                          <td className="px-4 py-2 text-body">
                            {OUTCOME_LABEL[r.outcome] ?? r.outcome}
                          </td>
                          <td className="px-4 py-2 text-ink tabular-nums">
                            {r.score}
                          </td>
                          <td className="px-4 py-2 text-muted tabular-nums">
                            {Math.round(r.durationMs / 1000)}s
                          </td>
                          <td className="px-4 py-2 text-muted tabular-nums">
                            {date(r.finishedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      {!invalid && <p className="mt-4 text-sm text-muted">
        Participantes: {groups.length} · Corridas: {visible.length}
      </p>}
    </div>
  );
}

function Admin() {
  const [tab, setTab] = useState<Tab>("participantes");
  let content = <Results />;
  if (tab === "participantes") {
    content = <Participants />;
  } else if (tab === "evaluaciones") {
    content = <AssessmentResults />;
  } else if (tab === "sus") {
    content = <SusResults />;
  } else if (tab === "testers") {
    content = <Testers />;
  }

  const tabClassName = (active: boolean) =>
    `h-9 rounded-md px-3 text-sm font-medium transition ${
      active ? "bg-surface-strong text-ink" : "text-body hover:bg-canvas-soft"
    }`;

  return (
    <div className="min-h-screen bg-canvas">
      <AppHeader etiqueta="Administración" />

      <main className="mx-auto max-w-7xl p-6">
        <div
          className="mt-4 flex flex-wrap gap-1 border-b border-hairline pb-3"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "testers"}
            onClick={() => setTab("testers")}
            className={tabClassName(tab === "testers")}
          >
            Testers
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "participantes"}
            onClick={() => setTab("participantes")}
            className={tabClassName(tab === "participantes")}
          >
            Participantes
          </button>
          <button type="button" role="tab" aria-selected={tab === "evaluaciones"} onClick={() => setTab("evaluaciones")} className={tabClassName(tab === "evaluaciones")}>Evaluaciones</button>
          <button type="button" role="tab" aria-selected={tab === "sus"} onClick={() => setTab("sus")} className={tabClassName(tab === "sus")}>Encuesta SUS</button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "resultados"}
            onClick={() => setTab("resultados")}
            className={tabClassName(tab === "resultados")}
          >
            Resultados
          </button>
        </div>

        <section className="mt-4">{content}</section>
      </main>
    </div>
  );
}

export default Admin;
