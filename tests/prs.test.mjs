import test from 'node:test';
import assert from 'node:assert/strict';
import { weightTrend, topDiscipline, addDaysToDateStr, firstWithinFourWeeks } from '../src/lib/prs.ts';

test('weightTrend: sin mediciones de peso devuelve null', () => {
  assert.equal(weightTrend([]), null);
  assert.equal(weightTrend([{ date: '2026-09-01', weight_kg: null }]), null);
});

test('weightTrend: una sola medición devuelve null (no hay línea base distinta)', () => {
  assert.equal(weightTrend([{ date: '2026-09-01', weight_kg: 80 }]), null);
});

test('weightTrend: baja de peso da un delta negativo y dice contra qué fecha compara', () => {
  const result = weightTrend([
    { date: '2026-08-04', weight_kg: 80 },
    { date: '2026-09-01', weight_kg: 78.5 },
  ]);
  assert.deepEqual(result, { deltaKg: -1.5, baselineDate: '2026-08-04' });
});

test('weightTrend: sube de peso da un delta positivo', () => {
  const result = weightTrend([
    { date: '2026-08-04', weight_kg: 78.5 },
    { date: '2026-09-01', weight_kg: 80 },
  ]);
  assert.deepEqual(result, { deltaKg: 1.5, baselineDate: '2026-08-04' });
});

test('weightTrend: mediciones a pocos días entre sí no cuentan como "hace 4 semanas" -> null', () => {
  // Antes comparaba contra el 28/08 (4 días) y lo mostraba como "vs. hace 4 semanas".
  const result = weightTrend([
    { date: '2026-08-28', weight_kg: 79.5 },
    { date: '2026-09-01', weight_kg: 80 },
  ]);
  assert.equal(result, null);
});

test('weightTrend: medición mensual (31 días) sí da tendencia', () => {
  const result = weightTrend([
    { date: '2026-08-01', weight_kg: 80 },
    { date: '2026-09-01', weight_kg: 78.5 },
  ]);
  assert.deepEqual(result, { deltaKg: -1.5, baselineDate: '2026-08-01' });
});

test('weightTrend: elige la medición más cercana a 28 días antes, no la más vieja', () => {
  const result = weightTrend([
    { date: '2026-07-20', weight_kg: 83 }, // 43 días: fuera de la ventana
    { date: '2026-07-25', weight_kg: 82 }, // 38 días
    { date: '2026-08-06', weight_kg: 81 }, // 26 días <- la más cercana a 28
    { date: '2026-08-25', weight_kg: 79.5 }, // 7 días: muy cerca
    { date: '2026-09-01', weight_kg: 80 },
  ]);
  assert.deepEqual(result, { deltaKg: -1, baselineDate: '2026-08-06' });
});

test('weightTrend: con `today`, una última medición de hace más de 4 semanas no es tendencia actual', () => {
  const rows = [
    { date: '2026-03-01', weight_kg: 80 },
    { date: '2026-03-29', weight_kg: 78.5 },
  ];
  assert.equal(weightTrend(rows, '2026-09-01'), null);
  assert.deepEqual(weightTrend(rows, '2026-04-26'), { deltaKg: -1.5, baselineDate: '2026-03-01' });
});

test('weightTrend: funciona igual si las mediciones llegan desordenadas', () => {
  const result = weightTrend([
    { date: '2026-09-01', weight_kg: 80 },
    { date: '2026-08-04', weight_kg: 78.5 },
  ]);
  assert.deepEqual(result, { deltaKg: 1.5, baselineDate: '2026-08-04' });
});

test('addDaysToDateStr: aritmética de fechas civiles, sin efecto del horario de verano', () => {
  // Cruza el cambio de horario de marzo (hemisferio norte) y fin de mes/año.
  assert.equal(addDaysToDateStr('2026-04-01', -28), '2026-03-04');
  assert.equal(addDaysToDateStr('2026-11-15', -28), '2026-10-18');
  assert.equal(addDaysToDateStr('2027-01-03', -7), '2026-12-27');
  assert.equal(addDaysToDateStr('2028-02-28', 1), '2028-02-29');
});

test('firstWithinFourWeeks: límite inclusivo a exactamente 28 días aunque cruce un cambio de horario', () => {
  const points = [
    { date: '2026-03-03', v: 1 },
    { date: '2026-03-04', v: 2 }, // 28 días antes del 1/4, cruzando el cambio de horario
    { date: '2026-04-01', v: 3 },
  ];
  assert.equal(firstWithinFourWeeks(points).date, '2026-03-04');
  assert.equal(firstWithinFourWeeks([]), undefined);
});

test('topDiscipline: lista vacía devuelve null', () => {
  assert.equal(topDiscipline([]), null);
});

test('topDiscipline: devuelve la disciplina con más sesiones', () => {
  const result = topDiscipline([
    { discipline: 'gym', sessionCount: 2, totalMinutes: null, setCount: 10 },
    { discipline: 'running', sessionCount: 5, totalMinutes: 120, setCount: null },
  ]);
  assert.equal(result?.discipline, 'running');
});

test('topDiscipline: en un empate gana la primera entrada de la lista', () => {
  const result = topDiscipline([
    { discipline: 'gym', sessionCount: 3, totalMinutes: null, setCount: 10 },
    { discipline: 'running', sessionCount: 3, totalMinutes: 90, setCount: null },
  ]);
  assert.equal(result?.discipline, 'gym');
});
