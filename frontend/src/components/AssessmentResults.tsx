import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import AdminDateRange from './AdminDateRange'
import { hasInvalidDateRange, todayInEcuador } from '../lib/adminDateRange'
import {
  fetchAssessmentResults,
  type AssessmentResults as AssessmentResultsData,
} from '../lib/api'
import { assessmentResultsToCsv, downloadCsv } from '../lib/resultsCsv'

export default function AssessmentResults() {
  const [results, setResults] = useState<AssessmentResultsData | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const invalid = hasInvalidDateRange(desde, hasta)

  useEffect(() => {
    if (invalid) {
      setResults(null)
      setError(false)
      return
    }
    let cancelled = false
    setResults(null)
    setError(false)
    fetchAssessmentResults(desde || undefined, hasta || undefined).then(
      (value) => { if (!cancelled) setResults(value) },
      () => { if (!cancelled) setError(true) },
    )
    return () => { cancelled = true }
  }, [retry, desde, hasta, invalid])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="min-w-0 flex-[1_1_18rem] text-sm text-body">
          Puntajes de 0 a 21. El filtro conserva el par para comparar.
        </p>
        <div className="ml-auto flex flex-wrap items-end justify-end gap-2">
          <AdminDateRange
            desde={desde}
            hasta={hasta}
            onDesdeChange={setDesde}
            onHastaChange={setHasta}
            onClear={() => { setDesde(''); setHasta('') }}
          />
          <button
            type="button"
            disabled={!results || results.rows.length === 0 || invalid}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-control bg-surface px-3 text-sm text-ink disabled:opacity-60"
            onClick={() => results && downloadCsv(`evaluaciones-${todayInEcuador()}.csv`, assessmentResultsToCsv(results.rows))}
          >
            <Download aria-hidden className="size-4" />
            Exportar CSV
          </button>
        </div>
      </div>
      {invalid ? null : error ? (
        <div>
          <p role="alert" className="text-sm text-danger">No pudimos cargar las evaluaciones.</p>
          <button type="button" className="min-h-11 text-link underline" onClick={() => setRetry((value) => value + 1)}>Reintentar</button>
        </div>
      ) : !results ? (
        <p role="status" className="text-sm text-body">Cargando evaluaciones…</p>
      ) : results.rows.length === 0 ? (
        <p className="text-sm text-muted">No hay evaluaciones para este rango.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm text-body">
            <thead>
              <tr className="border-b border-hairline text-muted">
                <th className="p-3">Seudónimo</th>
                <th className="p-3">Versión</th>
                <th className="p-3">Inicial</th>
                <th className="p-3">Final</th>
                <th className="p-3">Diferencia</th>
              </tr>
            </thead>
            <tbody>
              {results.rows.map((row) => (
                <tr key={`${row.pseudonym}:${row.version}`} className="border-b border-hairline">
                  <td className="p-3">{row.pseudonym}</td>
                  <td className="p-3">{row.version}</td>
                  <td className="p-3">{row.pretest?.score ?? (row.baselineMissing ? 'Sin medición inicial' : 'Pendiente')}</td>
                  <td className="p-3">{row.posttest?.score ?? 'Pendiente'}</td>
                  <td className="p-3">{row.pretest && row.posttest ? row.improvement ?? '—' : 'No comparable'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {results && !invalid && (
        <p className="text-sm text-muted">
          Participantes: {results.participantCount} · Mediciones en rango: {results.measurementCount}
        </p>
      )}
    </div>
  )
}
