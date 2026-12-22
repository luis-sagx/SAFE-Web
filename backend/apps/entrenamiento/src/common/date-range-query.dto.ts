import { IsOptional, Matches } from 'class-validator';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class DateRangeQueryDto {
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, {
    message: 'La fecha inicial debe usar el formato AAAA-MM-DD.',
  })
  desde?: string;

  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, {
    message: 'La fecha final debe usar el formato AAAA-MM-DD.',
  })
  hasta?: string;
}
