import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import AdminDateRange from './AdminDateRange'
import { hasInvalidDateRange, todayInEcuador } from '../lib/adminDateRange'
import { fetchSusResults, type SusResults as SusResultsData } from '../lib/api'
import { downloadCsv, susResultsToCsv } from '../lib/resultsCsv'

export default function SusResults() {
  const [results, setResults] = useState<SusResultsData | null>(null)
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
    fetchSusResults(desde || undefined, hasta || undefined).then(
      (value) => { if (!cancelled) setResults(value) },
      () => { if (!cancelled) setError(true) },
    )
    return () => { cancelled = true }
  }, [retry, desde, hasta, invalid])

  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <p className="text-sm text-body">
        Respuestas de usabilidad. El puntaje SUS va de 0 a 100.
      </p>
      <div className="flex flex-wrap items-end gap-2">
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
          onClick={() => results && downloadCsv(`encuesta-sus-${todayInEcuador()}.csv`, susResultsToCsv(results.rows))}
        >
          <Download aria-hidden className="size-4" />
          Exportar CSV
        </button>
      </div>
    </div>
    {invalid ? null : error ? <div><p role="alert" className="text-sm text-danger">No pudimos cargar las respuestas de la encuesta SUS.</p><button className="min-h-11 text-link underline" onClick={() => setRetry((value) => value + 1)}>Reintentar</button></div>
      : !results ? <p role="status" className="text-sm text-body">Cargando respuestas SUS…</p>
        : results.rows.length === 0 ? <p className="text-sm text-muted">No hay respuestas para este rango.</p>
          : <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-sm text-body"><thead><tr className="border-b border-hairline text-muted"><th className="p-3">Seudónimo</th><th className="p-3">Versión</th><th className="p-3">Puntaje SUS</th>{Array.from({ length: 10 }, (_, index) => <th key={index} className="p-3">P{index + 1}</th>)}</tr></thead><tbody>{results.rows.map((row) => <tr key={`${row.pseudonym}-${row.version}`} className="border-b border-hairline"><td className="p-3">{row.pseudonym}</td><td className="p-3">{row.version}</td><td className="p-3">{row.score}</td>{row.answers.map((answer, index) => <td key={index} className="p-3">{answer}</td>)}</tr>)}</tbody></table></div>}
    {results && !invalid && <p className="text-sm text-muted">Participantes: {results.participantCount} · Respuestas: {results.responseCount}</p>}
  </div>
}
