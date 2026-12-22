import { hasInvalidDateRange } from '../lib/adminDateRange'

interface AdminDateRangeProps {
  desde: string
  hasta: string
  onDesdeChange: (value: string) => void
  onHastaChange: (value: string) => void
  onClear: () => void
}

export default function AdminDateRange({
  desde,
  hasta,
  onDesdeChange,
  onHastaChange,
  onClear,
}: AdminDateRangeProps) {
  const invalid = hasInvalidDateRange(desde, hasta)
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-medium text-muted">
        <span>Desde</span>
        <input
          type="date"
          lang="es-EC"
          value={desde}
          onChange={(event) => onDesdeChange(event.target.value)}
          aria-label="Desde"
          className="mt-1 block h-9 rounded-md border border-hairline-strong bg-surface px-2 text-sm text-ink"
        />
      </label>
      <label className="text-xs font-medium text-muted">
        <span>Hasta</span>
        <input
          type="date"
          lang="es-EC"
          value={hasta}
          onChange={(event) => onHastaChange(event.target.value)}
          aria-label="Hasta"
          className="mt-1 block h-9 rounded-md border border-hairline-strong bg-surface px-2 text-sm text-ink"
        />
      </label>
      <button
        type="button"
        onClick={onClear}
        disabled={!desde && !hasta}
        className="h-9 rounded-md px-2 text-sm font-medium text-link underline disabled:text-muted disabled:no-underline"
      >
        Limpiar
      </button>
      {invalid && (
        <p role="alert" className="basis-full text-xs text-danger">
          La fecha inicial no puede ser posterior a la fecha final.
        </p>
      )}
    </div>
  )
}
