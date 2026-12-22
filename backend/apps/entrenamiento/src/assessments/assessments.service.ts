import { ConflictException, Injectable } from '@nestjs/common';
import { pseudonym } from '@comun';
import type { JwtPayload } from '@comun';
import { Prisma } from '../../../../generated/entrenamiento/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAssessmentDto } from './create-assessment.dto';
import { ASSESSMENT_VERSION, scoreAssessment } from './questionnaire';
import { ASSESSMENT_SCENARIOS } from './scenario-cohort';
import { dateRange } from '../common/date-range';
import type { DateRangeQueryDto } from '../common/date-range-query.dto';

type DepartmentRow = { participantId: string; department: string | null };

/// La evaluación inicial puede ser de una cuenta anterior al campo y la final no.
function departmentOf(rows: DepartmentRow[]): string | null {
  return rows.find((row) => row.department)?.department ?? null;
}

/// Corridas y SUS no guardan el departamento: lo toman de las evaluaciones.
export async function departmentsByParticipant(
  prisma: PrismaService,
): Promise<Map<string, string>> {
  const rows = await prisma.assessment.findMany({
    where: { department: { not: null } },
    select: { participantId: true, department: true },
  });
  const departments = new Map<string, string>();
  for (const row of rows)
    if (row.department) departments.set(row.participantId, row.department);
  return departments;
}

@Injectable()
export class AssessmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async status(participantId: string) {
    const [assessments, runs] = await Promise.all([
      this.prisma.assessment.findMany({
        where: { participantId, version: ASSESSMENT_VERSION },
      }),
      this.prisma.scenarioRun.findMany({
        where: { participantId },
        select: { scenarioId: true },
        distinct: ['scenarioId'],
      }),
    ]);
    const pretestCompleted = assessments.some((row) => row.phase === 'PRE');
    const posttestCompleted = assessments.some((row) => row.phase === 'POST');
    const attempted = new Set(runs.map((run) => run.scenarioId));
    return {
      pretestRequired: !pretestCompleted,
      baselineMissing: false,
      pretestCompleted,
      posttestAvailable:
        !posttestCompleted &&
        pretestCompleted &&
        ASSESSMENT_SCENARIOS.every((id) => attempted.has(id)),
      posttestCompleted,
    };
  }

  async create(participant: JwtPayload, dto: CreateAssessmentDto) {
    const status = await this.status(participant.sub);
    if (dto.phase === 'PRE' && !status.pretestRequired) {
      throw new ConflictException(
        'La evaluación inicial ya existe o no corresponde a tu recorrido.',
      );
    }
    if (dto.phase === 'POST' && !status.posttestAvailable) {
      throw new ConflictException(
        'La evaluación final ya existe o aún debes terminar los escenarios.',
      );
    }
    try {
      await this.prisma.assessment.create({
        data: {
          participantId: participant.sub,
          participantSeq: participant.seq,
          version: dto.version,
          phase: dto.phase,
          ageRange: dto.ageRange,
          gender: dto.gender,
          department: participant.department ?? null,
          answerRows: {
            create: dto.answers.map((answer, index) => ({
              questionId: index + 1,
              answer,
            })),
          },
          score: scoreAssessment(dto.answers),
          consentAccepted: dto.consentAccepted ?? null,
          consentVersion: dto.consentVersion ?? null,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya enviaste esta evaluación.');
      }
      throw error;
    }
    return this.status(participant.sub);
  }

  async results(query?: DateRangeQueryDto) {
    const range = dateRange(query);
    const matchingAssessments = range
      ? await this.prisma.assessment.findMany({
          where: { version: ASSESSMENT_VERSION, submittedAt: range },
          select: { participantId: true },
        })
      : undefined;
    const participantIds = matchingAssessments
      ? [...new Set(matchingAssessments.map((row) => row.participantId))]
      : undefined;
    const assessments = await this.prisma.assessment.findMany({
      where: {
        version: ASSESSMENT_VERSION,
        ...(participantIds ? { participantId: { in: participantIds } } : {}),
      },
      include: { answerRows: true },
    });
    const participants = new Map<string, number>();
    for (const row of assessments)
      participants.set(row.participantId, row.participantSeq);
    const byParticipant = new Map<string, typeof assessments>();
    for (const row of assessments) {
      const rows = byParticipant.get(row.participantId) ?? [];
      rows.push(row);
      byParticipant.set(row.participantId, rows);
    }
    const response = (row: (typeof assessments)[number] | undefined) =>
      row
        ? {
            ageRange: row.ageRange,
            gender: row.gender,
            answers: row.answerRows
              .slice()
              .sort((left, right) => left.questionId - right.questionId)
              .map((answer) => answer.answer),
            score: row.score,
          }
        : null;
    const rows = [...participants]
      .sort((a, b) => a[1] - b[1])
      .map(([id, seq]) => {
        const rows = byParticipant.get(id) ?? [];
        const pretest = response(rows.find((row) => row.phase === 'PRE'));
        const posttest = response(rows.find((row) => row.phase === 'POST'));
        return {
          pseudonym: pseudonym(seq),
          version: ASSESSMENT_VERSION,
          department: departmentOf(rows),
          baselineMissing: !pretest,
          pretest,
          posttest,
          improvement:
            pretest && posttest ? posttest.score - pretest.score : null,
        };
      });
    return {
      rows,
      participantCount: rows.length,
      measurementCount: matchingAssessments?.length ?? assessments.length,
    };
  }
}
