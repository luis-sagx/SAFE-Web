import { BadRequestException } from '@nestjs/common';
import type { DateRangeQueryDto } from './date-range-query.dto';

const ECUADOR_TIME_ZONE = 'America/Guayaquil';
const FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: ECUADOR_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export interface DateRange {
  gte?: Date;
  lt?: Date;
}

function parseDateOnly(value: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match)
    throw new BadRequestException('La fecha debe usar el formato AAAA-MM-DD.');

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new BadRequestException('La fecha indicada no existe.');
  }
  return { year, month, day };
}

function nextDate(value: { year: number; month: number; day: number }) {
  const date = new Date(Date.UTC(value.year, value.month - 1, value.day + 1));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function ecuadorMidnight(value: {
  year: number;
  month: number;
  day: number;
}): Date {
  const target = Date.UTC(value.year, value.month - 1, value.day);
  let instant = target;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = Object.fromEntries(
      FORMATTER.formatToParts(new Date(instant)).map((part) => [
        part.type,
        part.value,
      ]),
    );
    const represented = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    instant += target - represented;
  }
  return new Date(instant);
}

export function dateRange(query?: DateRangeQueryDto): DateRange | undefined {
  if (!query?.desde && !query?.hasta) return undefined;
  const start = query.desde ? parseDateOnly(query.desde) : undefined;
  const end = query.hasta ? parseDateOnly(query.hasta) : undefined;
  if (
    start &&
    end &&
    Date.UTC(start.year, start.month - 1, start.day) >
      Date.UTC(end.year, end.month - 1, end.day)
  ) {
    throw new BadRequestException(
      'La fecha inicial no puede ser posterior a la fecha final.',
    );
  }
  return {
    ...(start ? { gte: ecuadorMidnight(start) } : {}),
    ...(end ? { lt: ecuadorMidnight(nextDate(end)) } : {}),
  };
}
