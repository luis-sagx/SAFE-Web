import { validate } from 'class-validator';
import { DateRangeQueryDto } from './date-range-query.dto';
import { dateRange } from './date-range';

describe('Rango de fechas de Ecuador', () => {
  it('incluye todo el último día del año civil de Guayaquil', () => {
    expect(dateRange({ desde: '2026-12-31', hasta: '2026-12-31' })).toEqual({
      gte: new Date('2026-12-31T05:00:00.000Z'),
      lt: new Date('2027-01-01T05:00:00.000Z'),
    });
  });

  it('admite un solo límite y deja abierta la otra fecha', () => {
    expect(dateRange({ desde: '2026-12-24' })).toEqual({
      gte: new Date('2026-12-24T05:00:00.000Z'),
    });
    expect(dateRange({ hasta: '2028-02-29' })).toEqual({
      lt: new Date('2028-03-01T05:00:00.000Z'),
    });
    expect(dateRange({})).toBeUndefined();
  });

  it.each([
    [{ desde: '24/12/2026' }, 'La fecha debe usar el formato AAAA-MM-DD.'],
    [{ hasta: '2026-02-29' }, 'La fecha indicada no existe.'],
    [
      { desde: '2026-12-25', hasta: '2026-12-24' },
      'La fecha inicial no puede ser posterior a la fecha final.',
    ],
  ])('rechaza el rango %j', (query, message) => {
    expect(() => dateRange(query)).toThrow(message);
  });
});

describe('Consulta de fechas', () => {
  it('admite fechas ISO sin hora y permite omitir los límites', async () => {
    expect(await validate(new DateRangeQueryDto())).toEqual([]);
    expect(
      await validate(
        Object.assign(new DateRangeQueryDto(), {
          desde: '2026-12-24',
          hasta: '2026-12-25',
        }),
      ),
    ).toEqual([]);
  });

  it('identifica el campo que contiene una fecha con formato incorrecto', async () => {
    const errors = await validate(
      Object.assign(new DateRangeQueryDto(), {
        desde: '2026-12-24T00:00:00Z',
        hasta: '25/12/2026',
      }),
    );
    expect(errors.map(({ property }) => property)).toEqual(['desde', 'hasta']);
  });
});
