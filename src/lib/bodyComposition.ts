export interface BodyCompositionInput {
  sex: 'femenino' | 'masculino' | null;
  neckCm: number | null;
  waistCm: number | null;
  hipCm: number | null;
  heightCm: number | null;
}

// Método Navy (US Navy circumference method). Requiere cuello+cintura+altura
// siempre, y además cadera si es mujer. Si falta cualquier dato requerido,
// devuelve null en vez de inventar un número — ver
// docs/superpowers/specs/2026-09-26-progreso-dashboard-y-fitbit-design.md
// sección 2.1 sobre por qué se descartaron fórmulas menos confiables
// (BMI+edad) para esto.
export function estimateBodyFatPercent(input: BodyCompositionInput): number | null {
  const { sex, neckCm, waistCm, hipCm, heightCm } = input;
  if (!sex || neckCm === null || waistCm === null || heightCm === null) return null;
  if (waistCm <= neckCm) return null; // circunferencias no fisiológicas — no calcular

  if (sex === 'masculino') {
    const pct =
      495 /
        (1.0324 -
          0.19077 * Math.log10(waistCm - neckCm) +
          0.15456 * Math.log10(heightCm)) -
      450;
    return Math.round(pct * 10) / 10;
  }

  if (hipCm === null) return null;
  if (waistCm + hipCm <= neckCm) return null;
  const pct =
    495 /
      (1.29579 -
        0.35004 * Math.log10(waistCm + hipCm - neckCm) +
        0.221 * Math.log10(heightCm)) -
    450;
  return Math.round(pct * 10) / 10;
}

// Sustituto de "% músculo" (no existe fórmula confiable por circunferencias
// sin bioimpedancia/DEXA): masa magra en kg = peso × (1 − %grasa/100).
// Incluye músculo + hueso + órganos, no es "% músculo puro".
export function estimateLeanMassKg(weightKg: number, bodyFatPercent: number | null): number | null {
  if (bodyFatPercent === null) return null;
  return Math.round(weightKg * (1 - bodyFatPercent / 100) * 10) / 10;
}

// Fila de `measurements` con lo mínimo que necesitan los helpers de abajo
// (tipado estructural: este archivo no importa nada en runtime para que los
// tests de Node lo puedan cargar directo).
export interface BodyCompositionRow {
  weight_kg: number | null;
  height_cm: number | null;
  waist_cm: number | null;
  hip_cm: number | null;
  neck_cm: number | null;
  body_fat_percent?: number | null;
  fat_free_mass_kg?: number | null;
}

export interface BodyCompositionValue {
  value: number;
  // true = medido por bioimpedancia (InBody); false = estimado.
  measured: boolean;
}

// % de grasa a mostrar para una fila: el medido por InBody si existe, si no
// la estimación Navy por circunferencias. Nunca mezcla: si hay medido, la
// estimación se ignora aunque también se pueda calcular.
export function bodyFatPercentFor(
  row: BodyCompositionRow,
  sex: 'femenino' | 'masculino' | null
): BodyCompositionValue | null {
  if (typeof row.body_fat_percent === 'number') return { value: row.body_fat_percent, measured: true };
  const estimated = estimateBodyFatPercent({
    sex,
    neckCm: row.neck_cm,
    waistCm: row.waist_cm,
    hipCm: row.hip_cm,
    heightCm: row.height_cm,
  });
  return estimated === null ? null : { value: estimated, measured: false };
}

// Masa magra: la masa libre de grasa del InBody si existe; si no, peso ×
// (1 − %grasa) con el % de grasa que haya (medido o estimado).
export function leanMassKgFor(
  row: BodyCompositionRow,
  sex: 'femenino' | 'masculino' | null
): BodyCompositionValue | null {
  if (typeof row.fat_free_mass_kg === 'number') return { value: row.fat_free_mass_kg, measured: true };
  if (row.weight_kg === null) return null;
  const fat = bodyFatPercentFor(row, sex);
  const lean = estimateLeanMassKg(row.weight_kg, fat?.value ?? null);
  return lean === null ? null : { value: lean, measured: fat!.measured };
}

export interface DatedValue<V> {
  value: V;
  date: string;
}

// Último valor no nulo de cada fila según `pick`, recorriendo por fecha (no
// asume orden de entrada). Así una medición manual de hoy que solo trae el
// peso no "borra" las métricas de un InBody de hace dos semanas: cada
// tarjeta muestra el último valor que exista de esa métrica.
export function latestDated<R extends { date: string }, V>(
  rows: R[],
  pick: (row: R) => V | null | undefined
): DatedValue<V> | null {
  const sorted = [...rows].sort((a, b) => b.date.localeCompare(a.date));
  for (const row of sorted) {
    const v = pick(row);
    if (v !== null && v !== undefined) return { value: v, date: row.date };
  }
  return null;
}
