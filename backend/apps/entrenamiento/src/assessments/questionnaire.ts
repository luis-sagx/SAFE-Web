import original from './questionnaire.v1.json';
import revised from './questionnaire.v2.json';

export const CURRENT_ASSESSMENT_VERSION = revised.version;
export const ASSESSMENT_VERSIONS = [original.version, revised.version];
export const CONSENT_VERSION = revised.consentVersion;
export const AGE_RANGES = revised.ageRanges;
export const GENDERS = revised.genders;

function questionnaireFor(version: number) {
  return version === revised.version ? revised : original;
}

export function getQuestionnaire(version: number) {
  const { ageRanges, genders, items } = questionnaireFor(version);
  return {
    version,
    ageRanges,
    genders,
    questions: items.map(({ prompt, options }, index) => ({
      id: index + 1,
      prompt,
      options,
    })),
  };
}

export function scoreAssessment(version: number, answers: number[]): number {
  const { answerKey } = questionnaireFor(version);
  return answers.reduce(
    (score, answer, index) => score + Number(answer === answerKey[index]),
    0,
  );
}
