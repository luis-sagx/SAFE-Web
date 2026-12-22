import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  pseudonym,
  readPemKey,
  type AttestationPayload,
  type JwtPayload,
} from '@comun';
import { Prisma } from '../../../../generated/entrenamiento/client';
import { PrismaService } from '../prisma/prisma.service';
import { departmentsByParticipant } from '../assessments/assessments.service';
import { ASSESSMENT_VERSION } from '../assessments/questionnaire';
import { SUS_VERSION } from '../sus/sus-survey';
import { CreateRunDto } from './dto/create-run.dto';
import { calculateProgress, TOTALS, THRESHOLDS } from './progreso';

/// Vida del pase entre servicios: un solo salto a través del cliente para
/// emitir y descargar el certificado, no una credencial de sesión. Sin
/// variable de entorno: no hay despliegue que necesite otro valor.
const ATTESTATION_EXPIRES_IN = '5m';

export interface RunResult {
  seudonimo: string;
  department: string | null;
  scenarioId: string;
  version: number;
  outcome: string;
  score: number;
  endingId: string;
  durationMs: number;
  startedAt: string;
  finishedAt: string;
}

@Injectable()
export class RunsService {
  /// Clave propia de `entrenamiento`: la única que firma atestaciones.
  /// `identidad` solo tiene la pública, y este servicio no tiene la privada
  /// de sesiones, así que ninguno puede fabricar lo del otro.
  private readonly attestationKey: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.attestationKey = readPemKey(config, 'ENTRENAMIENTO_JWT_PRIVATE_KEY');
  }

  async create(participant: JwtPayload, dto: CreateRunDto) {
    const baseline = await this.prisma.assessment.findUnique({
      where: {
        participantId_version_phase: {
          participantId: participant.sub,
          version: 1,
          phase: 'PRE',
        },
      },
    });
    if (!baseline) {
      throw new ConflictException(
        'Completa la evaluación inicial antes de comenzar el entrenamiento.',
      );
    }
    return this.prisma.scenarioRun.create({
      data: {
        participantId: participant.sub,
        participantSeq: participant.seq,
        scenarioId: dto.scenarioId,
        version: dto.version,
        outcome: dto.outcome,
        score: dto.score,
        endingId: dto.endingId,
        durationMs: dto.durationMs,
        startedAt: new Date(dto.startedAt),
        decisions: (dto.decisions ?? []) as Prisma.InputJsonValue,
      },
      select: { id: true, scenarioId: true, outcome: true, score: true },
    });
  }

  findMine(participantId: string) {
    return this.prisma.scenarioRun.findMany({
      where: { participantId },
      orderBy: { finishedAt: 'desc' },
      select: {
        id: true,
        scenarioId: true,
        version: true,
        outcome: true,
        score: true,
        endingId: true,
        durationMs: true,
        finishedAt: true,
      },
    });
  }

  /// Gating del módulo: el último resultado de cada escenario que el
  /// participante intentó, contra el umbral que exige `modulo`. 404 si
  /// `modulo` no está en THRESHOLDS en vez de devolver un progreso vacío: un
  /// nombre de módulo mal escrito no debe leerse como "cero avance".
  async progress(participantId: string, module: string) {
    const required = THRESHOLDS[module];
    const total = TOTALS[module];
    if (required === undefined || total === undefined) {
      throw new NotFoundException(`No existe el módulo "${module}".`);
    }

    const reset = await this.prisma.moduleReset.findFirst({
      where: { participantId, module },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const runs = await this.prisma.scenarioRun.findMany({
      where: {
        participantId,
        scenarioId: { startsWith: `${module}/` },
        // Una corrida encolada antes del reinicio puede guardarse después;
        // su inicio sigue perteneciendo a la ronda anterior.
        ...(reset ? { startedAt: { gt: reset.createdAt } } : {}),
      },
      select: { scenarioId: true, outcome: true, finishedAt: true },
    });

    return calculateProgress(module, required, total, runs);
  }

  async restart(participantId: string, module: string) {
    const required = THRESHOLDS[module];
    const total = TOTALS[module];
    if (required === undefined || total === undefined) {
      throw new NotFoundException(`No existe el módulo "${module}".`);
    }

    await this.prisma.moduleReset.create({ data: { participantId, module } });
    return calculateProgress(module, required, total, []);
  }

  /// Atestación para el certificado: comprueba TODOS los módulos que declara
  /// `THRESHOLDS` (no un número fijo) y firma un pase de un solo salto que
  /// `identidad` verificará para emitirlo. Nunca lleva nombre ni correo: solo
  /// lo que el análisis ya conoce del participante (ver `JwtPayload`).
  ///
  /// 409 y no 200-con-lista-vacía: quien pide una atestación sin cumplir
  /// todavía no tiene nada que canjear, y el cliente necesita saber qué le
  /// falta para mostrarlo, no solo que la petición "funcionó".
  async attestation(participant: JwtPayload): Promise<{ atestacion: string }> {
    const modules = Object.keys(THRESHOLDS);
    const [progressByModule, posttest, susResponse] = await Promise.all([
      Promise.all(
        modules.map((module) => this.progress(participant.sub, module)),
      ),
      this.prisma.assessment.findUnique({
        where: {
          participantId_version_phase: {
            participantId: participant.sub,
            version: ASSESSMENT_VERSION,
            phase: 'POST',
          },
        },
        select: { id: true },
      }),
      this.prisma.susResponse.findUnique({
        where: {
          participantId_version: {
            participantId: participant.sub,
            version: SUS_VERSION,
          },
        },
        select: { id: true },
      }),
    ]);

    const missing = progressByModule
      .filter((p) => !p.aprobado)
      .map((p) => p.modulo);

    if (missing.length > 0) {
      throw new ConflictException({
        message: 'Todavía no apruebas todos los módulos.',
        faltan: missing,
      });
    }

    if (!posttest || !susResponse) {
      throw new ConflictException(
        'Completa la evaluación final y la encuesta de usabilidad antes de solicitar el certificado.',
      );
    }

    const payload: AttestationPayload = {
      sub: participant.sub,
      seq: participant.seq,
      modulos: modules,
      calificacion: progressByModule.reduce(
        (total, progress) => total + progress.aprobados,
        0,
      ),
      typ: 'atestacion',
    };

    const attestation = await this.jwt.signAsync(payload, {
      privateKey: this.attestationKey,
      expiresIn: ATTESTATION_EXPIRES_IN,
    });

    return { atestacion: attestation };
  }

  /// Todas las corridas del estudio para el supervisor, seudonimizadas. Se
  /// devuelven como JSON; el panel las muestra y las exporta a CSV.
  ///
  /// Sale el código pseudónimo (P001), nunca un dato personal: no hay `join`
  /// con el participante ni forma de hacerlo. Los datos personales viven en
  /// otro servicio, en otro schema, bajo otro rol de Postgres, este método no
  /// podría filtrarlos aunque se escribiera mal.
  async results(): Promise<RunResult[]> {
    const [runs, departments] = await Promise.all([
      this.prisma.scenarioRun.findMany({
        orderBy: [{ participantSeq: 'asc' }, { finishedAt: 'asc' }],
      }),
      departmentsByParticipant(this.prisma),
    ]);

    return runs.map((run) => ({
      seudonimo: pseudonym(run.participantSeq),
      department: departments.get(run.participantId) ?? null,
      scenarioId: run.scenarioId,
      version: run.version,
      outcome: run.outcome,
      score: run.score,
      endingId: run.endingId,
      durationMs: run.durationMs,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt.toISOString(),
    }));
  }
}
