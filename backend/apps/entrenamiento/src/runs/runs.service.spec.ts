import { generateKeyPairSync } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { JwtPayload } from '@comun';
import { RunsService } from './runs.service';
import { TOTALS, THRESHOLDS } from './progreso';
import type { PrismaService } from '../prisma/prisma.service';

/// Firma-simulada: guarda el último payload firmado para que los tests lo
/// inspeccionen, sin depender de un secreto real.
function jwtFake() {
  let latestPayload: unknown;
  const jwt = {
    signAsync: (payload: unknown) => {
      latestPayload = payload;
      return Promise.resolve('token-simulado');
    },
  } as unknown as JwtService;
  return { jwt, latestPayload: () => latestPayload };
}

/// Clave real (el constructor la valida), aunque la firma sea simulada.
const ATTESTATION_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
const config = {
  getOrThrow: () => Buffer.from(ATTESTATION_KEY).toString('base64'),
} as unknown as ConfigService;

interface MockRun {
  scenarioId: string;
  [k: string]: unknown;
}

/// Filtra por `scenarioId.startsWith`, igual que hace la consulta real de
/// `progreso()`: sin esto, dos módulos distintos en la misma lista de corridas
/// se contarían entre sí y el test no distinguiría "aprobado" de "no
/// aprobado" por módulo.
function serviceWith(
  runs: MockRun[],
  jwt?: JwtService,
  latestReset?: Date,
  gates: { posttest?: boolean; susResponse?: boolean } = {},
) {
  const prisma = {
    scenarioRun: {
      findMany: ({
        where,
      }: {
        where?: {
          scenarioId?: { startsWith?: string };
          startedAt?: { gt?: Date };
        };
      } = {}) => {
        const prefix = where?.scenarioId?.startsWith;
        const filtered = prefix
          ? runs.filter((r) => r.scenarioId.startsWith(prefix))
          : runs;
        return Promise.resolve(
          where?.startedAt?.gt
            ? filtered.filter(
                (r) => (r.startedAt as Date) > where.startedAt!.gt!,
              )
            : filtered,
        );
      },
    },
    moduleReset: {
      findFirst: () =>
        Promise.resolve(latestReset ? { createdAt: latestReset } : null),
      create: () => Promise.resolve({ createdAt: new Date() }),
    },
    assessment: {
      findUnique: () =>
        Promise.resolve(gates.posttest === false ? null : { id: 'posttest' }),
      findMany: () =>
        Promise.resolve([{ participantId: 'p-7', department: 'Biblioteca' }]),
    },
    susResponse: {
      findUnique: () =>
        Promise.resolve(gates.susResponse === false ? null : { id: 'sus' }),
    },
  } as unknown as PrismaService;

  return new RunsService(prisma, jwt ?? jwtFake().jwt, config);
}

function runFixture(overrides: Record<string, unknown> = {}) {
  return {
    participantId: 'p-7',
    participantSeq: 7,
    scenarioId: 'phishing/factura-sri',
    version: 1,
    outcome: 'CORRECTO',
    score: 100,
    endingId: 'e_verifica',
    durationMs: 42_000,
    startedAt: new Date('2026-08-01T10:00:00.000Z'),
    finishedAt: new Date('2026-08-01T10:00:42.000Z'),
    ...overrides,
  };
}

describe('RunsService.resultados', () => {
  it('mapea cada corrida a su fila seudonimizada', async () => {
    const [row] = await serviceWith([runFixture()]).results();

    expect(row).toEqual({
      seudonimo: 'P007',
      department: 'Biblioteca',
      scenarioId: 'phishing/factura-sri',
      version: 1,
      outcome: 'CORRECTO',
      score: 100,
      endingId: 'e_verifica',
      durationMs: 42_000,
      startedAt: '2026-08-01T10:00:00.000Z',
      finishedAt: '2026-08-01T10:00:42.000Z',
    });
  });

  // La garantía de privacidad del estudio. Este servicio no tiene la tabla de
  // participantes en su schema ni permiso sobre el schema que la tiene. Aun así
  // se prueba: si alguien reintrodujera un campo personal en ScenarioRun, esto
  // lo atraparía.
  it('nunca incluye datos personales aunque vengan en la fila', async () => {
    const [row] = await serviceWith([
      runFixture({
        nombre: 'María Pérez',
        email: 'maria@gmail.com',
        telefono: '0991234567',
      }),
    ]).results();

    const text = JSON.stringify(row);
    expect(text).not.toContain('María');
    expect(text).not.toContain('maria@gmail.com');
    expect(text).not.toContain('0991234567');
    expect(row.seudonimo).toBe('P007');
  });
});

/// Los `TOTALS[modulo]` (8) escenarios intentados, los primeros
/// `THRESHOLDS[modulo]` (6) en CORRECTO y el resto en lo que sea: lo mínimo que
/// `calculateProgress` cuenta como aprobado desde que también exige haber
/// jugado los 8, no solo llegar al umbral (progreso.ts).
function approvedRuns(module: string) {
  return Array.from({ length: TOTALS[module] }, (_, i) => ({
    scenarioId: `${module}/e${i}`,
    outcome:
      i < THRESHOLDS[module] ? ('CORRECTO' as const) : ('INCORRECTO' as const),
    finishedAt: new Date(`2026-08-01T10:00:${String(i).padStart(2, '0')}.000Z`),
  }));
}

const PARTICIPANT: JwtPayload = {
  sub: 'uuid-participante',
  seq: 7,
  role: 'PARTICIPANT',
  typ: 'access',
};

describe('RunsService.progreso', () => {
  it('404 si el módulo no está en THRESHOLDS ni en TOTALS', async () => {
    await expect(
      serviceWith([]).progress('p1', 'no-existe'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('calcula el progreso de un módulo real con las corridas del participante', async () => {
    const runs = [
      {
        scenarioId: 'phishing/factura-sri',
        outcome: 'CORRECTO' as const,
        finishedAt: new Date('2026-08-01T10:00:00.000Z'),
      },
    ];

    const progress = await serviceWith(runs).progress('p1', 'phishing');

    expect(progress).toMatchObject({
      modulo: 'phishing',
      aprobados: 1,
      requeridos: 6,
    });
  });

  it('ignora las corridas anteriores al último reinicio del módulo', async () => {
    const before = new Date('2026-08-01T10:00:00.000Z');
    const reset = new Date('2026-08-02T10:00:00.000Z');
    const after = new Date('2026-08-03T10:00:00.000Z');
    const progress = await serviceWith(
      [
        {
          scenarioId: 'phishing/a',
          outcome: 'CORRECTO',
          startedAt: before,
          finishedAt: after,
        },
        {
          scenarioId: 'phishing/b',
          outcome: 'INCORRECTO',
          startedAt: after,
          finishedAt: after,
        },
      ],
      undefined,
      reset,
    ).progress('p1', 'phishing');

    expect(progress.escenarios).toEqual([
      { id: 'phishing/b', ultimoOutcome: 'INCORRECTO' },
    ]);
    expect(progress.aprobados).toBe(0);
  });

  it('reinicia en cero aun si había escenarios jugados', async () => {
    const result = await serviceWith([
      { scenarioId: 'phishing/a', outcome: 'CORRECTO', finishedAt: new Date() },
    ]).restart('p1', 'phishing');

    expect(result.escenarios).toEqual([]);
    expect(result.aprobados).toBe(0);
  });

  it('registra el reinicio para el participante y módulo correctos', async () => {
    const create = jest.fn().mockResolvedValue({ createdAt: new Date() });
    const service = new RunsService(
      { moduleReset: { create } } as unknown as PrismaService,
      jwtFake().jwt,
      config,
    );

    await service.restart('p1', 'phishing');

    expect(create).toHaveBeenCalledWith({
      data: { participantId: 'p1', module: 'phishing' },
    });
  });
});

describe('RunsService.atestacion', () => {
  it('firma la atestación cuando todos los módulos de THRESHOLDS están aprobados', async () => {
    const modules = Object.keys(THRESHOLDS);
    const runs = modules.flatMap((m) => approvedRuns(m));
    const { jwt, latestPayload } = jwtFake();

    const result = await serviceWith(runs, jwt).attestation(PARTICIPANT);

    expect(result).toEqual({ atestacion: 'token-simulado' });
    expect(latestPayload()).toEqual({
      sub: PARTICIPANT.sub,
      seq: PARTICIPANT.seq,
      modulos: modules,
      // Suma de THRESHOLDS[modulo] para cada módulo: `approvedRuns` deja
      // exactamente ese número en CORRECTO por módulo. Calculado y no fijo,
      // para no romper cada vez que se añade o cambia un módulo.
      calificacion: modules.reduce((total, m) => total + THRESHOLDS[m], 0),
      typ: 'atestacion',
    });
  });

  it('incluye riesgo físico entre los módulos exigidos para el certificado', async () => {
    const modules = Object.keys(THRESHOLDS);
    const { jwt, latestPayload } = jwtFake();

    await serviceWith(
      modules.flatMap((m) => approvedRuns(m)),
      jwt,
    ).attestation(PARTICIPANT);

    expect((latestPayload() as { modulos: string[] }).modulos).toContain(
      'fisico',
    );
  });

  // El endpoint no exige un número fijo de módulos: exige TODOS los que
  // declara THRESHOLDS. Si mañana se añade uno más, este test lo exigiría
  // igual sin cambiar una línea (spec 2026-09-03 §5.1).
  it('rechaza con 409 y nombra los módulos que faltan', async () => {
    const modules = Object.keys(THRESHOLDS);
    const [first, ...rest] = modules;
    // Al primer módulo le falta una corrida: 5 de 6.
    const firstModuleRuns = approvedRuns(first).slice(0, THRESHOLDS[first] - 1);
    const runs = [...firstModuleRuns, ...rest.flatMap((m) => approvedRuns(m))];

    let error: unknown;
    try {
      await serviceWith(runs).attestation(PARTICIPANT);
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      message: 'Todavía no apruebas todos los módulos.',
      faltan: [first],
    });
  });

  it('rechaza la atestación si falta el posttest o la encuesta SUS', async () => {
    const runs = Object.keys(THRESHOLDS).flatMap((module) =>
      approvedRuns(module),
    );

    await expect(
      serviceWith(runs, undefined, undefined, { posttest: false }).attestation(
        PARTICIPANT,
      ),
    ).rejects.toThrow(
      'Completa la evaluación final y la encuesta de usabilidad',
    );

    await expect(
      serviceWith(runs, undefined, undefined, {
        susResponse: false,
      }).attestation(PARTICIPANT),
    ).rejects.toThrow(
      'Completa la evaluación final y la encuesta de usabilidad',
    );
  });
});

describe('RunsService evaluación inicial', () => {
  it('impide registrar entrenamiento sin PRE aunque exista una exención histórica', async () => {
    const prisma = {
      scenarioRun: { create: () => Promise.resolve({ id: 'run' }) },
      assessment: { findUnique: () => Promise.resolve(null) },
      assessmentBaselineExemption: {
        findUnique: () => Promise.resolve({ participantId: PARTICIPANT.sub }),
      },
    } as unknown as PrismaService;
    const service = new RunsService(prisma, jwtFake().jwt, config);
    await expect(
      service.create(PARTICIPANT, {
        scenarioId: 'phishing/factura-sri',
        version: 1,
        outcome: 'INCORRECTO',
        score: 0,
        endingId: 'fin',
        durationMs: 10,
        startedAt: '2026-10-01T00:00:00Z',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
