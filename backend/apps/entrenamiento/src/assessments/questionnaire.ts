import questionnaire from './questionnaire.v1.json';
import revision from './questionnaire.v2.json';

export const CURRENT_ASSESSMENT_VERSION = revision.version;
export const ASSESSMENT_VERSIONS = [questionnaire.version, revision.version];
export const CONSENT_VERSION = questionnaire.consentVersion;
export const AGE_RANGES = questionnaire.ageRanges;
export const GENDERS = questionnaire.genders;

const questions = questionnaire.items.map((item, index) => ({
  id: index + 1,
  prompt: item.prompt,
  options: item.options,
}));
const replacements: Partial<
  Record<number, (typeof questionnaire.items)[number]>
> = revision.items;
const revisedQuestions = questions.map((question) => ({
  ...question,
  ...replacements[question.id],
}));

export function getQuestionnaire(version: number) {
  return {
    version,
    ageRanges: AGE_RANGES,
    genders: GENDERS,
    questions: version === revision.version ? revisedQuestions : questions,
  };
}

export function scoreAssessment(answers: number[]): number {
  // La versión 2 conserva la posición de la opción correcta de cada pregunta.
  return answers.reduce(
    (score, answer, index) =>
      score + Number(answer === questionnaire.answerKey[index]),
    0,
  );
}
