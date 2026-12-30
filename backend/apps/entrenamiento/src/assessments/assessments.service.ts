import { ConflictException, Injectable } from '@nestjs/common';
import { pseudonym } from '@comun';
import type { JwtPayload } from '@comun';
import { Prisma } from '../../../../generated/entrenamiento/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAssessmentDto } from './create-assessment.dto';
import {
  ASSESSMENT_VERSIONS,
  CURRENT_ASSESSMENT_VERSION,
  getQuestionnaire,
  scoreAssessment,
} from './questionnaire';
import { ASSESSMENT_SCENARIOS } from './scenario-cohort';
import { dateRange } from '../common/date-range';
import type { DateRangeQueryDto } from '../common/date-range-query.dto';

@Injectable()
export class AssessmentsService {
  constructor(private readonly prisma: PrismaService) {}

  private async participantAssessments(participantId: string) {
    const assessments = await this.prisma.assessment.findMany({
      where: { participantId, version: { in: ASSESSMENT_VERSIONS } },
      select: { phase: true, version: true },
      orderBy: { version: 'asc' },
    });
    const initial = assessments.find((row) => row.phase === 'PRE');
    const version =
      initial?.version ?? assessments[0]?.version ?? CURRENT_ASSESSMENT_VERSION;
    return {
      version,
      pretestCompleted: initial !== undefined,
      posttestCompleted: assessments.some(
        (row) => row.phase === 'POST' && row.version === version,
      ),
    };
  }

  async questionnaire(participantId: string) {
    const { version } = await this.participantAssessments(participantId);
    return getQuestionnaire(version);
  }

  async status(participantId: string, expectedVersion?: number) {
    const [{ version, pretestCompleted, posttestCompleted }, runs] =
      await Promise.all([
        this.participantAssessments(participantId),
        this.prisma.scenarioRun.findMany({
          where: { participantId },
          select: { scenarioId: true },
          distinct: ['scenarioId'],
        }),
      ]);
    if (expectedVersion !== undefined && expectedVersion !== version) {
      throw new ConflictException(
        'La versión de esta evaluación cambió. Actualiza la página para cargar el cuestionario que te corresponde.',
      );
    }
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
    const status = await this.status(participant.sub, dto.version);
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
          answerRows: {
            create: dto.answers.map((answer, index) => ({
              questionId: index + 1,
              answer,
            })),
          },
          score: scoreAssessment(dto.version, dto.answers),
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
          where: {
            version: { in: ASSESSMENT_VERSIONS },
            submittedAt: range,
          },
          select: { participantId: true, version: true },
        })
      : undefined;
    const assessments = await this.prisma.assessment.findMany({
      where: matchingAssessments
        ? { OR: matchingAssessments }
        : { version: { in: ASSESSMENT_VERSIONS } },
      orderBy: [{ participantSeq: 'asc' }, { version: 'asc' }],
      include: { answerRows: true },
    });
    const pairs = new Map<string, typeof assessments>();
    for (const row of assessments) {
      const key = `${row.participantId}:${row.version}`;
      const rows = pairs.get(key) ?? [];
      rows.push(row);
      pairs.set(key, rows);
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
    const rows = [...pairs.values()].map((rows) => {
      const { participantSeq, version } = rows[0];
      const pretest = response(rows.find((row) => row.phase === 'PRE'));
      const posttest = response(rows.find((row) => row.phase === 'POST'));
      return {
        pseudonym: pseudonym(participantSeq),
        version,
        baselineMissing: !pretest,
        pretest,
        posttest,
        improvement:
          pretest && posttest ? posttest.score - pretest.score : null,
      };
    });
    return {
      rows,
      participantCount: new Set(assessments.map((row) => row.participantId))
        .size,
      measurementCount: matchingAssessments?.length ?? assessments.length,
    };
  }
}
