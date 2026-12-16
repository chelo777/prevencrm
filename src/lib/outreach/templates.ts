// Plantillas base de secuencias (texto plano, cortas, una sola pregunta).
// Son punto de partida: se editan en /empresas/secuencias.

export interface StepDraft {
  wait_days: number;
  subject: string;
  body: string;
}
export interface SequenceTemplate {
  key: string;
  label: string;
  name: string;
  steps: StepDraft[];
}

const FIRMA = "Saludos,\n{asesor}\nAsesora comercial · Prevención Salud\n{ciudad}";

function followups(subject: string): StepDraft[] {
  return [
    {
      wait_days: 3,
      subject: `Re: ${subject}`,
      body: `Hola, te escribo de nuevo por si el correo anterior se perdió entre otros.\n\nArmo comparaciones de cobertura médica para equipos como el de {empresa}: cuánto pagaría cada persona derivando sus aportes y qué cobertura tendría. No le suma un costo fijo a la empresa.\n\n¿Te la paso? Con saber cuántas personas son alcanza para empezar.\n\n${FIRMA}`,
    },
    {
      wait_days: 5,
      subject: `Re: ${subject}`,
      body: `Hola, último correo de mi parte para no llenarte la casilla.\n\nSi la cobertura médica del equipo es tema de otra persona en {empresa}, ¿me decís a quién le escribo? Y si ahora no es el momento, no hay problema.\n\n${FIRMA}`,
    },
  ];
}

function sequence(key: string, label: string, subject: string, opening: string): SequenceTemplate {
  return {
    key,
    label,
    name: `${label} — 3 correos`,
    steps: [
      {
        wait_days: 0,
        subject,
        body: `Hola, ¿cómo estás?\n\n${opening}\n\n¿Te sirve que te pase una comparación con números para tu equipo? Son cinco minutos.\n\n${FIRMA}`,
      },
      ...followups(subject),
    ],
  };
}

export const SEQUENCE_TEMPLATES: SequenceTemplate[] = [
  sequence(
    "general",
    "General",
    "Cobertura médica para el equipo de {empresa}",
    "Soy {asesor}, asesora de Prevención Salud. Trabajo con empresas de {ciudad} que quieren darle a su equipo una cobertura médica mejor sin sumar un costo fijo.\n\nEn muchos casos el empleado deriva sus aportes y la diferencia que paga es menor de lo que imagina, y la empresa suma un beneficio que ayuda a retener gente.",
  ),
  sequence(
    "contables",
    "Estudios contables",
    "Cobertura médica para el equipo del estudio",
    "Soy {asesor}, asesora de Prevención Salud. Trabajo con estudios contables que quieren darle a su equipo una cobertura médica mejor sin sumar un costo fijo para el estudio.\n\nEn muchos casos el empleado deriva sus aportes y la diferencia que paga es menor de lo que imagina, y el estudio suma un beneficio que ayuda a retener gente en temporada alta.",
  ),
  sequence(
    "software",
    "Software y tecnología",
    "Cobertura médica para el equipo de {empresa}",
    "Soy {asesor}, asesora de Prevención Salud. Trabajo con empresas de tecnología que compiten por perfiles difíciles de conseguir y quieren sumar una buena cobertura médica como beneficio, sin agregar un costo fijo.\n\nCon la derivación de aportes, muchas personas del equipo pagan poca diferencia o ninguna por un plan mejor que el que tienen.",
  ),
  sequence(
    "concesionarias",
    "Concesionarias",
    "Cobertura médica para el equipo de {empresa}",
    "Soy {asesor}, asesora de Prevención Salud. Trabajo con concesionarias de {ciudad} que quieren mejorar la cobertura médica de vendedores, administración y taller sin sumar un costo fijo.\n\nCon la derivación de aportes, la diferencia que paga cada persona suele ser menor de lo que imagina, y para la empresa es un beneficio que ayuda a retener gente.",
  ),
];
