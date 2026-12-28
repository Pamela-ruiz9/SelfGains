import { MUSCLES } from './muscles.ts';
import type { Workout, WorkoutSet, WorkoutSession } from '../types/db';

export interface WorkoutWithSets extends Workout {
  sets: WorkoutSet[];
}

export interface ExercisePR {
  exerciseId: string;
  weight: number;
  date: string;
}

export interface ProgressPoint {
  date: string;
  maxWeight: number;
  estimated1RM: number;
  volume: number;
}

export interface SuggestedSet {
  reps: number;
  weight: number;
  status: 'progress' | 'hold' | 'deload';
}

const WEIGHT_INCREMENT_KG = 2.5;
const LOW_RPE_THRESHOLD = 4;
const HIGH_RPE_THRESHOLD = 9;
const STREAK_REQUIRED = 3;
const DELOAD_FACTOR = 0.9; // -10%

function roundToHalf(n: number): number {
  return Math.round(n * 2) / 2;
}

// One entry per date this exercise was logged — the day's heaviest set (same
// "which set represents the session" rule used everywhere else in this
// file) — sorted most-recent first.
function sessionsForExercise(
  workouts: WorkoutWithSets[],
  exerciseId: string
): { date: string; set: WorkoutSet }[] {
  const heaviestByDate = new Map<string, WorkoutSet>();
  for (const workout of workouts) {
    for (const set of workout.sets) {
      if (set.exercise_id !== exerciseId) continue;
      const current = heaviestByDate.get(workout.date);
      if (!current || set.weight > current.weight) heaviestByDate.set(workout.date, set);
    }
  }
  return Array.from(heaviestByDate.entries())
    .map(([date, set]) => ({ date, set }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// RPE-autoregulated progression: hold the same weight/reps as last time by
// default.
//
// - Bump the weight (+WEIGHT_INCREMENT_KG) once the last STREAK_REQUIRED
//   sessions all came in under LOW_RPE_THRESHOLD — a sustained "this has
//   gotten easy" signal, not a single easy day.
// - Suggest a deload (-10%, rounded to the nearest 0.5kg) when the last
//   STREAK_REQUIRED sessions were all at HIGH_RPE_THRESHOLD+ AND the same
//   weight — grinding near failure without progressing, a plateau signal.
// - A session with no RPE recorded can't confirm either streak, so it breaks
//   both same as a value outside the threshold would.
//
// Returns null if the exercise has never been logged.
export function suggestNextSet(workouts: WorkoutWithSets[], exerciseId: string): SuggestedSet | null {
  const sessions = sessionsForExercise(workouts, exerciseId);
  if (sessions.length === 0) return null;

  const mostRecent = sessions[0].set;
  const lastStreak = sessions.slice(0, STREAK_REQUIRED);
  const streakFull = lastStreak.length === STREAK_REQUIRED;

  const readyToProgress =
    streakFull && lastStreak.every(({ set }) => set.rpe !== null && set.rpe < LOW_RPE_THRESHOLD);

  const stalledAtHighEffort =
    !readyToProgress &&
    streakFull &&
    lastStreak.every(
      ({ set }) =>
        set.rpe !== null && set.rpe >= HIGH_RPE_THRESHOLD && set.weight === mostRecent.weight
    );

  if (readyToProgress) {
    return { reps: mostRecent.reps, weight: mostRecent.weight + WEIGHT_INCREMENT_KG, status: 'progress' };
  }
  if (stalledAtHighEffort) {
    return {
      reps: mostRecent.reps,
      weight: roundToHalf(mostRecent.weight * DELOAD_FACTOR),
      status: 'deload',
    };
  }
  return { reps: mostRecent.reps, weight: mostRecent.weight, status: 'hold' };
}

export interface MuscleGroup {
  muscleId: string;
  entries: ExercisePR[];
}

// For each exercise_id, the single heaviest set ever logged (any date).
export function calculatePRs(workouts: WorkoutWithSets[]): ExercisePR[] {
  const prsByExercise = new Map<string, ExercisePR>();
  for (const workout of workouts) {
    for (const set of workout.sets) {
      const current = prsByExercise.get(set.exercise_id);
      if (!current || set.weight > current.weight) {
        prsByExercise.set(set.exercise_id, {
          exerciseId: set.exercise_id,
          weight: set.weight,
          date: workout.date,
        });
      }
    }
  }
  return Array.from(prsByExercise.values());
}

// Epley formula: estimated weight liftable for 1 rep given a set actually
// performed at (weight, reps). Overestimates at high rep ranges (20+) — a
// known, accepted limitation, not special-cased.
function estimatedOneRepMax(weight: number, reps: number): number {
  return weight * (1 + reps / 30);
}

interface DailyExerciseTotals {
  maxWeight: number;
  estimated1RM: number;
  volume: number;
}

// For ONE exercise_id, one point per date, sorted chronologically:
// - maxWeight: the heaviest set that day (unchanged behavior).
// - estimated1RM: the HIGHEST estimated 1RM among that day's sets — not
//   necessarily the set with maxWeight. A 90kg x5 set (1RM ~105kg) can beat
//   a 100kg x1 set (1RM ~103.3kg) on the same day; the 90kg set wins.
// - volume: sum of weight * reps across ALL sets that day, not just the
//   heaviest.
export function progressForExercise(
  workouts: WorkoutWithSets[],
  exerciseId: string
): ProgressPoint[] {
  const totalsByDate = new Map<string, DailyExerciseTotals>();
  for (const workout of workouts) {
    for (const set of workout.sets) {
      if (set.exercise_id !== exerciseId) continue;
      const current = totalsByDate.get(workout.date) ?? {
        maxWeight: 0,
        estimated1RM: 0,
        volume: 0,
      };
      totalsByDate.set(workout.date, {
        maxWeight: Math.max(current.maxWeight, set.weight),
        estimated1RM: Math.max(current.estimated1RM, estimatedOneRepMax(set.weight, set.reps)),
        volume: current.volume + set.weight * set.reps,
      });
    }
  }
  return Array.from(totalsByDate.entries())
    .map(([date, totals]) => ({
      date,
      maxWeight: totals.maxWeight,
      estimated1RM: Math.round(totals.estimated1RM * 10) / 10,
      volume: totals.volume,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// A PR whose exercise_id isn't in the current exercise library (e.g. logged
// against an exercise later renamed or removed from src/content/exercises/)
// falls into this bucket instead of being silently dropped — muscleLabel()
// has no entry for it either, so it displays as-is via that function's own
// fallback.
const UNKNOWN_MUSCLE = 'Otros';

// Groups PRs by each exercise's primary muscle, in the same order as the
// MUSCLES taxonomy, skipping muscles with no PRs. Any PR that can't be
// matched to a known exercise/muscle goes in a trailing "Otros" group rather
// than disappearing.
export function groupPRsByMuscle(
  prs: ExercisePR[],
  exercises: { id: string; muscle: string }[]
): MuscleGroup[] {
  const muscleByExerciseId = new Map(exercises.map((e) => [e.id, e.muscle]));
  const entriesByMuscle = new Map<string, ExercisePR[]>();
  for (const pr of prs) {
    const muscle = muscleByExerciseId.get(pr.exerciseId) ?? UNKNOWN_MUSCLE;
    const list = entriesByMuscle.get(muscle) ?? [];
    list.push(pr);
    entriesByMuscle.set(muscle, list);
  }
  const knownGroups = MUSCLES.filter((m) => entriesByMuscle.has(m.id)).map((m) => ({
    muscleId: m.id,
    entries: entriesByMuscle.get(m.id)!,
  }));
  const unknownEntries = entriesByMuscle.get(UNKNOWN_MUSCLE);
  return unknownEntries
    ? [...knownGroups, { muscleId: UNKNOWN_MUSCLE, entries: unknownEntries }]
    : knownGroups;
}

export interface WorkoutWithSessions extends Workout {
  sessions: WorkoutSession[];
}

export interface CardioPR {
  activityId: string;
  paceMinPerKm: number;
  distanceKm: number;
  durationMin: number;
  date: string;
}

export interface CardioProgressPoint {
  date: string;
  paceMinPerKm: number;
}

export interface DisciplineGroup {
  discipline: string;
  entries: CardioPR[];
}

// For each activity_id, the fastest pace (lowest duration_min / distance_km)
// ever logged. Sessions with no distance (combate) never produce a pace and
// are skipped entirely — there's no "record" for a duration-only session.
export function calculateCardioPRs(workouts: WorkoutWithSessions[]): CardioPR[] {
  const prsByActivity = new Map<string, CardioPR>();
  for (const workout of workouts) {
    for (const session of workout.sessions) {
      if (session.distance_km === null) continue;
      const pace = session.duration_min / session.distance_km;
      const current = prsByActivity.get(session.activity_id);
      if (!current || pace < current.paceMinPerKm) {
        prsByActivity.set(session.activity_id, {
          activityId: session.activity_id,
          paceMinPerKm: pace,
          distanceKm: session.distance_km,
          durationMin: session.duration_min,
          date: workout.date,
        });
      }
    }
  }
  return Array.from(prsByActivity.values());
}

// For ONE activity_id, one point per date with that day's fastest pace,
// sorted chronologically. Mirrors progressForExercise.
export function progressForCardioActivity(
  workouts: WorkoutWithSessions[],
  activityId: string
): CardioProgressPoint[] {
  const bestPaceByDate = new Map<string, number>();
  for (const workout of workouts) {
    for (const session of workout.sessions) {
      if (session.activity_id !== activityId || session.distance_km === null) continue;
      const pace = session.duration_min / session.distance_km;
      const current = bestPaceByDate.get(workout.date);
      if (current === undefined || pace < current) {
        bestPaceByDate.set(workout.date, pace);
      }
    }
  }
  return Array.from(bestPaceByDate.entries())
    .map(([date, paceMinPerKm]) => ({ date, paceMinPerKm }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// A PR whose activity_id isn't in the current activities collection (e.g. an
// activity later renamed or removed) falls into this bucket instead of
// disappearing — same fallback as groupPRsByMuscle for gym.
const UNKNOWN_DISCIPLINE = 'Otros';

// Groups cardio PRs by discipline ('running' | 'natacion'), skipping
// disciplines with no PRs. Combate never appears here (calculateCardioPRs
// already excludes it).
export function groupCardioPRsByDiscipline(
  prs: CardioPR[],
  activities: { id: string; discipline: string }[]
): DisciplineGroup[] {
  const disciplineByActivityId = new Map(activities.map((a) => [a.id, a.discipline]));
  const entriesByDiscipline = new Map<string, CardioPR[]>();
  for (const pr of prs) {
    const discipline = disciplineByActivityId.get(pr.activityId) ?? UNKNOWN_DISCIPLINE;
    const list = entriesByDiscipline.get(discipline) ?? [];
    list.push(pr);
    entriesByDiscipline.set(discipline, list);
  }
  const order = ['running', 'natacion'];
  const knownGroups = order
    .filter((d) => entriesByDiscipline.has(d))
    .map((d) => ({ discipline: d, entries: entriesByDiscipline.get(d)! }));
  const unknownEntries = entriesByDiscipline.get(UNKNOWN_DISCIPLINE);
  return unknownEntries
    ? [...knownGroups, { discipline: UNKNOWN_DISCIPLINE, entries: unknownEntries }]
    : knownGroups;
}

export interface DisciplineSummary {
  discipline: string;
  sessionCount: number; // distinct days trained in this discipline
  totalMinutes: number | null; // null for gym — sets have no duration logged
  setCount: number | null; // null for session-based disciplines (running/natacion/combate)
}

// One entry per discipline the user has actually logged something in —
// disciplines with zero activity are omitted entirely rather than shown as
// empty, so this doubles as "which disciplines do you practice".
export function summarizeByDiscipline(
  workouts: (WorkoutWithSets & WorkoutWithSessions)[],
  activities: { id: string; discipline: string }[]
): DisciplineSummary[] {
  const disciplineByActivityId = new Map(activities.map((a) => [a.id, a.discipline]));

  const gymDates = new Set<string>();
  let gymSetCount = 0;
  const cardioStats = new Map<string, { dates: Set<string>; totalMinutes: number }>();

  for (const workout of workouts) {
    if (workout.sets.length > 0) {
      gymDates.add(workout.date);
      gymSetCount += workout.sets.length;
    }
    for (const session of workout.sessions) {
      const discipline = disciplineByActivityId.get(session.activity_id) ?? UNKNOWN_DISCIPLINE;
      const stat = cardioStats.get(discipline) ?? { dates: new Set<string>(), totalMinutes: 0 };
      stat.dates.add(workout.date);
      stat.totalMinutes += session.duration_min;
      cardioStats.set(discipline, stat);
    }
  }

  const summaries: DisciplineSummary[] = [];
  if (gymDates.size > 0) {
    summaries.push({
      discipline: 'gym',
      sessionCount: gymDates.size,
      totalMinutes: null,
      setCount: gymSetCount,
    });
  }
  for (const discipline of ['running', 'natacion', 'combate', UNKNOWN_DISCIPLINE]) {
    const stat = cardioStats.get(discipline);
    if (!stat) continue;
    summaries.push({
      discipline,
      sessionCount: stat.dates.size,
      totalMinutes: Math.round(stat.totalMinutes),
      setCount: null,
    });
  }
  return summaries;
}

export interface MeasurementPoint {
  date: string;
  value: number;
}

// One point per date that has a non-null value for this measurement key,
// sorted chronologically — mirrors progressForExercise/progressForCardioActivity.
// Genérico sobre la fila (issue #9): acepta `Measurement[]` tal cual, sin
// exigir una firma de índice `[key: string]`, y `key` tiene que ser una
// columna real de esa fila.
export function progressForMeasurement<T extends { date: string }>(
  history: T[],
  key: keyof T
): MeasurementPoint[] {
  return history
    .filter((m) => typeof m[key] === 'number')
    .map((m) => ({ date: m.date, value: m[key] as number }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// Formats a pace in minutes-per-km as "M:SS /km" (e.g. 5.5 -> "5:30 /km").
export function formatPace(paceMinPerKm: number): string {
  const totalSeconds = Math.round(paceMinPerKm * 60);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')} /km`;
}

export interface RecentPR {
  kind: 'gym' | 'cardio';
  label: string; // nombre del ejercicio/actividad, ya resuelto por el caller
  date: string;
  display: string; // valor ya formateado para mostrar (ej. "92 kg" o "5:30 /km")
}

// El PR (de cualquier tipo) con la fecha más reciente entre gimnasio y
// cardio — para el tile "PR reciente" de la franja de resumen del
// dashboard. `exerciseNameById`/`activityNameById` deben venir ya resueltos
// por el caller (ProgressList ya tiene ambos mapas armados).
// Si las fechas son iguales (mismo día), el PR de gimnasio gana.
export function mostRecentPR(
  gymPRs: ExercisePR[],
  cardioPRs: CardioPR[],
  exerciseNameById: Map<string, string>,
  activityNameById: Map<string, string>,
  weightUnit: 'kg' | 'lb',
  kgToDisplayFn: (kg: number, unit: 'kg' | 'lb') => number
): RecentPR | null {
  const gymCandidate = gymPRs.reduce<ExercisePR | null>(
    (best, pr) => (!best || pr.date > best.date ? pr : best),
    null
  );
  const cardioCandidate = cardioPRs.reduce<CardioPR | null>(
    (best, pr) => (!best || pr.date > best.date ? pr : best),
    null
  );

  if (!gymCandidate && !cardioCandidate) return null;
  if (gymCandidate && (!cardioCandidate || gymCandidate.date >= cardioCandidate.date)) {
    return {
      kind: 'gym',
      label: exerciseNameById.get(gymCandidate.exerciseId) ?? gymCandidate.exerciseId,
      date: gymCandidate.date,
      display: `${kgToDisplayFn(gymCandidate.weight, weightUnit)} ${weightUnit}`,
    };
  }
  return {
    kind: 'cardio',
    label: activityNameById.get(cardioCandidate!.activityId) ?? cardioCandidate!.activityId,
    date: cardioCandidate!.date,
    display: formatPace(cardioCandidate!.paceMinPerKm),
  };
}

// Suma (o resta) días a una fecha civil 'YYYY-MM-DD' con aritmética UTC y
// devuelve otra fecha civil. Comparar estos strings evita mezclar
// medianoche UTC (`new Date('YYYY-MM-DD')`) con `setDate` en hora local,
// que con un cambio de horario de verano en el medio corre el límite una
// hora (issue #8).
export function addDaysToDateStr(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

// Primer punto con fecha >= latest − 28 días (límite inclusivo, en fechas
// civiles). Lo usa el badge de tendencia de ProgressChart.
export function firstWithinFourWeeks<T extends { date: string }>(sortedAsc: T[]): T | undefined {
  if (sortedAsc.length === 0) return undefined;
  const cutoff = addDaysToDateStr(sortedAsc[sortedAsc.length - 1].date, -28);
  return sortedAsc.find((p) => p.date >= cutoff);
}

export interface WeightTrend {
  deltaKg: number; // positivo = subió, negativo = bajó
  // Fecha de la medición contra la que se compara — la tarjeta la muestra
  // para que "vs. …" diga exactamente contra qué (issue #2).
  baselineDate: string;
}

// Ventana de la línea base, en días antes de la última medición. Se busca
// el peso de "hace unas 4 semanas": la medición más cercana a 28 días antes,
// aceptando entre 3 y 6 semanas para que funcione también si la persona se
// pesa una vez por mes (31 días) y no compare contra hace 4 días.
const BASELINE_TARGET_DAYS = 28;
const BASELINE_MIN_DAYS = 21;
const BASELINE_MAX_DAYS = 42;

// Cambio de peso de la última medición contra la de hace ~4 semanas. Null si
// no hay una medición en esa ventana, o si `today` se pasa y la última
// medición tiene más de 4 semanas (una tendencia vieja no es la actual).
//
// No asume que `measurements` venga ordenado.
export function weightTrend(
  measurements: { date: string; weight_kg: number | null }[],
  today?: string
): WeightTrend | null {
  const withWeight = measurements
    .filter((m): m is { date: string; weight_kg: number } => m.weight_kg !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (withWeight.length === 0) return null;
  const latest = withWeight[withWeight.length - 1];
  if (today !== undefined && latest.date < addDaysToDateStr(today, -BASELINE_TARGET_DAYS)) return null;

  let baseline: { date: string; weight_kg: number } | null = null;
  let bestDistance = Infinity;
  for (const m of withWeight) {
    const ago = daysBetween(m.date, latest.date);
    if (ago < BASELINE_MIN_DAYS || ago > BASELINE_MAX_DAYS) continue;
    // `<=`: en empate gana la más reciente de las dos (recorrido ascendente).
    const distance = Math.abs(ago - BASELINE_TARGET_DAYS);
    if (distance <= bestDistance) {
      bestDistance = distance;
      baseline = m;
    }
  }
  if (!baseline) return null;
  return {
    deltaKg: Math.round((latest.weight_kg - baseline.weight_kg) * 10) / 10,
    baselineDate: baseline.date,
  };
}

// La disciplina con más sesiones dentro de la lista de resúmenes recibida
// (el caller decide el alcance: todo el historial, o solo una ventana de
// fechas ya filtrada). Null si la lista está vacía. Empate en sessionCount:
// gana la primera entrada de `summaries` — en la práctica, dado el orden
// fijo en que summarizeByDiscipline empuja sus resultados (gym, luego
// running/natacion/combate/otros), esto significa "gym gana empates",
// mismo espíritu que el desempate documentado en mostRecentPR.
export function topDiscipline(summaries: DisciplineSummary[]): DisciplineSummary | null {
  if (summaries.length === 0) return null;
  return summaries.reduce((best, s) => (s.sessionCount > best.sessionCount ? s : best), summaries[0]);
}
