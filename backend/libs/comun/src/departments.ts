// Se guarda la etiqueta tal cual (no un código) para que el CSV se lea sin tabla aparte;
// por eso cambiar un texto aquí separa en el análisis a quienes se registraron antes.
// Duplicada en `frontend/src/data/departments.ts`: son proyectos independientes.
export const DEPARTMENTS = [
  'Biblioteca',
  'Tecnologías de la Información y Comunicación (TICs)',
  'Bienestar Estudiantil',
  'Talento Humano',
  'Financiero',
  'Secretaría General',
  'Admisión y Registro',
  'Docencia',
  'Investigación',
  'Vinculación con la Sociedad',
  'Comunicación Social',
  'Logística y Servicios Generales',
  'Otro',
] as const;

export type Department = (typeof DEPARTMENTS)[number];
