const ECUADOR_DATE_FORMATTER = new Intl.DateTimeFormat('en', {
  timeZone: 'America/Guayaquil',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function hasInvalidDateRange(desde: string, hasta: string): boolean {
  return Boolean(desde && hasta && desde > hasta)
}

export function isWithinEcuadorDateRange(
  isoDate: string,
  desde: string,
  hasta: string,
): boolean {
  const parts = ECUADOR_DATE_FORMATTER.formatToParts(new Date(isoDate))
  const values: Record<string, string> = {}
  for (const part of parts) values[part.type] = part.value
  const localDate = `${values.year}-${values.month}-${values.day}`
  return (!desde || localDate >= desde) && (!hasta || localDate <= hasta)
}

export function todayInEcuador(): string {
  const parts = ECUADOR_DATE_FORMATTER.formatToParts(new Date())
  const values: Record<string, string> = {}
  for (const part of parts) values[part.type] = part.value
  return `${values.year}-${values.month}-${values.day}`
}
