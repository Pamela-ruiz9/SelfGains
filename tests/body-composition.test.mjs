import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateBodyFatPercent, estimateLeanMassKg } from '../src/lib/bodyComposition.ts';

test('estimateBodyFatPercent: hombre, datos completos', () => {
  const pct = estimateBodyFatPercent({
    sex: 'masculino',
    neckCm: 38,
    waistCm: 85,
    hipCm: null,
    heightCm: 178,
  });
  assert.ok(pct !== null);
  assert.ok(pct > 10 && pct < 25, `esperaba un % plausible, salió ${pct}`);
});

test('estimateBodyFatPercent: mujer, datos completos (usa cadera)', () => {
  const pct = estimateBodyFatPercent({
    sex: 'femenino',
    neckCm: 32,
    waistCm: 75,
    hipCm: 98,
    heightCm: 165,
  });
  assert.ok(pct !== null);
  assert.ok(pct > 10 && pct < 35, `esperaba un % plausible, salió ${pct}`);
});

test('estimateBodyFatPercent: mujer sin cadera devuelve null (falta un dato requerido)', () => {
  const pct = estimateBodyFatPercent({
    sex: 'femenino',
    neckCm: 32,
    waistCm: 75,
    hipCm: null,
    heightCm: 165,
  });
  assert.equal(pct, null);
});

test('estimateBodyFatPercent: sin sexo definido devuelve null', () => {
  const pct = estimateBodyFatPercent({
    sex: null,
    neckCm: 38,
    waistCm: 85,
    hipCm: null,
    heightCm: 178,
  });
  assert.equal(pct, null);
});

test('estimateBodyFatPercent: falta cuello devuelve null', () => {
  const pct = estimateBodyFatPercent({
    sex: 'masculino',
    neckCm: null,
    waistCm: 85,
    hipCm: null,
    heightCm: 178,
  });
  assert.equal(pct, null);
});

test('estimateLeanMassKg: peso × (1 − %grasa/100)', () => {
  assert.equal(estimateLeanMassKg(80, 20), 64);
  assert.equal(estimateLeanMassKg(60, 25), 45);
});

test('estimateLeanMassKg: %grasa null devuelve null', () => {
  assert.equal(estimateLeanMassKg(80, null), null);
});

test('estimateBodyFatPercent: falta cintura devuelve null', () => {
  const pct = estimateBodyFatPercent({
    sex: 'masculino',
    neckCm: 38,
    waistCm: null,
    hipCm: null,
    heightCm: 178,
  });
  assert.equal(pct, null);
});

test('estimateBodyFatPercent: falta altura devuelve null', () => {
  const pct = estimateBodyFatPercent({
    sex: 'masculino',
    neckCm: 38,
    waistCm: 85,
    hipCm: null,
    heightCm: null,
  });
  assert.equal(pct, null);
});

test('estimateBodyFatPercent: hombre con cintura <= cuello (no fisiológico) devuelve null', () => {
  const pct = estimateBodyFatPercent({
    sex: 'masculino',
    neckCm: 38,
    waistCm: 30,
    hipCm: null,
    heightCm: 178,
  });
  assert.equal(pct, null);
});

test('estimateBodyFatPercent: mujer con cintura + cadera <= cuello (no fisiológico) devuelve null', () => {
  const pct = estimateBodyFatPercent({
    sex: 'femenino',
    neckCm: 45,
    waistCm: 20,
    hipCm: 20,
    heightCm: 165,
  });
  assert.equal(pct, null);
});

import { bodyFatPercentFor, leanMassKgFor } from '../src/lib/bodyComposition.ts';

const NAVY_ROW = { weight_kg: 80, height_cm: 178, waist_cm: 85, hip_cm: null, neck_cm: 38 };

test('bodyFatPercentFor: prefiere el % medido por InBody sobre la estimación Navy', () => {
  assert.deepEqual(bodyFatPercentFor({ ...NAVY_ROW, body_fat_percent: 21.3 }, 'masculino'), {
    value: 21.3,
    measured: true,
  });
  const est = bodyFatPercentFor(NAVY_ROW, 'masculino');
  assert.equal(est.measured, false);
  assert.equal(est.value, estimateBodyFatPercent({ sex: 'masculino', neckCm: 38, waistCm: 85, hipCm: null, heightCm: 178 }));
  assert.equal(bodyFatPercentFor({ ...NAVY_ROW, neck_cm: null }, 'masculino'), null);
});

test('leanMassKgFor: usa la masa libre de grasa medida, si no la calcula', () => {
  assert.deepEqual(leanMassKgFor({ ...NAVY_ROW, fat_free_mass_kg: 61.2 }, null), { value: 61.2, measured: true });
  assert.deepEqual(leanMassKgFor({ ...NAVY_ROW, body_fat_percent: 25 }, null), { value: 60, measured: true });
  assert.equal(leanMassKgFor({ ...NAVY_ROW, weight_kg: null }, 'masculino'), null);
  assert.equal(leanMassKgFor(NAVY_ROW, null), null);
});

import { latestDated } from '../src/lib/bodyComposition.ts';

test('latestDated: último valor no nulo por fecha, aunque la fila más nueva no lo tenga', () => {
  const rows = [
    { date: '2026-11-06', weight_kg: 73.4, skeletal_muscle_mass_kg: 22.0 },
    { date: '2026-09-25', weight_kg: 75.4, skeletal_muscle_mass_kg: 22.4 }, // importado después, más viejo
    { date: '2026-12-01', weight_kg: 72.9, skeletal_muscle_mass_kg: null }, // manual, solo peso
  ];
  assert.deepEqual(latestDated(rows, (r) => r.weight_kg), { value: 72.9, date: '2026-12-01' });
  assert.deepEqual(latestDated(rows, (r) => r.skeletal_muscle_mass_kg), { value: 22.0, date: '2026-11-06' });
  assert.equal(latestDated(rows, () => null), null);
  assert.equal(latestDated([], (r) => r.weight_kg), null);
});
