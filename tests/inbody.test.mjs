import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInBodyLines, parseInBodyItems, groupTextItemsIntoLines, findTestDate } from '../src/lib/inbody.ts';
import { INBODY_270_ITEMS } from './fixtures-inbody270.mjs';

// Renglones tal como los arma groupTextItemsIntoLines a partir de un PDF con
// el layout de una hoja InBody 570 (secciones, escalas de barras, rangos
// normales y dos columnas fusionadas en un mismo renglón).
const EN_SHEET = [
  'InBody',
  'ID 0012345 Height 172.5cm Age 31 Gender Male Test Date / Time 2024.03.15 10:22',
  'Body Composition Analysis',
  'Total Body Water Soft Lean Mass Fat Free Mass Weight',
  'Total Body Water (L) 42.1 (36.4~44.5) 54.0 57.6 InBody Score 76/100 Points',
  'Protein (kg) 11.3 (9.7~11.9)',
  'Minerals (kg) 3.92 (3.37~4.11)',
  'Body Fat Mass (kg) 18.6 (8.7~17.4) 76.2',
  'Muscle-Fat Analysis',
  'Weight (kg) 55 70 85 100 115 130 145 160 175 190 205 76.2',
  'SMM (kg) 70 80 90 100 110 120 130 140 150 160 170 32.4',
  'Body Fat Mass (kg) 40 60 80 100 160 220 280 340 400 460 520 18.6',
  'Obesity Analysis',
  'BMI (kg/m²) 10.0 15.0 18.5 21.0 25.0 30.0 35.0 40.0 45.0 50.0 55.0 25.6',
  'PBF (%) 0.0 5.0 10.0 15.0 20.0 25.0 30.0 35.0 40.0 45.0 50.0 24.4',
  'Target Weight 70.1 kg',
  'Weight Control -6.1 kg',
  'ECW/TBW 0.360 0.370 0.380 0.390 0.400 0.410 0.420 0.381 Visceral Fat Level Level 8',
  'Basal Metabolic Rate 1,640 kcal',
  'Waist-Hip Ratio 0.91 0.80-0.90',
  'Body Composition History',
  'Weight (kg) 74.0 75.1 76.2',
];

const EXPECTED = {
  weight_kg: 76.2,
  height_cm: 172.5,
  skeletal_muscle_mass_kg: 32.4,
  body_fat_mass_kg: 18.6,
  body_fat_percent: 24.4,
  fat_free_mass_kg: 57.6,
  total_body_water_l: 42.1,
  protein_kg: 11.3,
  minerals_kg: 3.92,
  bmi: 25.6,
  visceral_fat_level: 8,
  bmr_kcal: 1640,
  waist_hip_ratio: 0.91,
  ecw_tbw_ratio: 0.381,
  inbody_score: 76,
};

test('hoja en inglés: extrae todas las métricas, fecha y deriva la masa libre de grasa', () => {
  const r = parseInBodyLines(EN_SHEET);
  assert.equal(r.date, '2024-03-15');
  assert.deepEqual(r.values, EXPECTED);
  assert.deepEqual(r.derived, ['fat_free_mass_kg']);
});

test('hoja en español: etiquetas con acentos, coma decimal y punto de miles', () => {
  const r = parseInBodyLines([
    'ID 0012345 Estatura 172.5cm Edad 31 Género Hombre Fecha 15.03.2024 10:22',
    'Agua Corporal Total (L) 42,1 (36,4~44,5) Puntuación InBody 76/100 Puntos',
    'Proteína (kg) 11,3 (9,7~11,9)',
    'Minerales (kg) 3,92 (3,37~4,11)',
    'Masa de Grasa Corporal (kg) 18,6 (8,7~17,4)',
    'Peso (kg) 55 70 85 100 115 130 145 160 175 190 205 76,2',
    'Masa Músculo Esquelética (kg) 70 80 90 100 110 120 130 140 150 160 170 32,4',
    'IMC (kg/m²) 10,0 15,0 18,5 21,0 25,0 30,0 35,0 40,0 45,0 50,0 55,0 25,6',
    'PGC (%) 0,0 5,0 10,0 15,0 20,0 25,0 30,0 35,0 40,0 45,0 50,0 24,4',
    'AEC/ACT 0,381 Nivel de Grasa Visceral Nivel 8',
    'Tasa Metabólica Basal 1.640 kcal',
    'Relación Cintura-Cadera 0,91 0,80-0,90',
  ]);
  assert.equal(r.date, '2024-03-15');
  assert.deepEqual(r.values, EXPECTED);
});

test('"Peso Objetivo" / "Target Weight" / "Control de Peso" no se confunden con el peso', () => {
  assert.deepEqual(parseInBodyLines(['Target Weight 70.1 kg', 'Weight Control -6.1 kg']).values, {});
  assert.deepEqual(parseInBodyLines(['Peso Objetivo 70,1 kg', 'Control de Peso -6,1 kg']).values, {});
});

test('hojas en libras se convierten a kg (masas) y estatura en ft/in a cm', () => {
  const r = parseInBodyLines(['Height 5ft 8.0in', 'Weight (lbs) 168.0', 'SMM (lbs) 71.4', 'Body Fat Mass (lbs) 41.0']);
  assert.equal(r.values.height_cm, 172.7);
  assert.equal(r.values.weight_kg, 76.2);
  assert.equal(r.values.skeletal_muscle_mass_kg, 32.4);
  assert.equal(r.values.body_fat_mass_kg, 18.6);
  // derivados cuando la hoja no los trae
  assert.equal(r.values.body_fat_percent, 24.4);
  assert.equal(r.values.bmi, 25.5);
  assert.deepEqual(r.derived.sort(), ['bmi', 'bmr_kcal', 'body_fat_percent', 'fat_free_mass_kg']);
  // metabolismo basal con la fórmula de InBody: 370 + 21.6 × (76.2 − 18.6)
  assert.equal(r.values.bmr_kcal, 1614);
});

test('valores fuera de rango plausible se ignoran (ticks, números de página)', () => {
  assert.deepEqual(parseInBodyLines(['Visceral Fat Level 150', 'BMI 3']).values, {});
});

test('PDF sin texto reconocible devuelve vacío', () => {
  const r = parseInBodyLines([]);
  assert.deepEqual(r, { date: null, values: {}, derived: [], history: [] });
});

test('fechas: prefiere el renglón etiquetado y entiende mm/dd cuando el día > 12', () => {
  assert.equal(findTestDate(['Printed 2025.01.01', 'Test Date 2024.03.15']), '2024-03-15');
  assert.equal(findTestDate(['Date 03/25/2024']), '2024-03-25');
  assert.equal(findTestDate(['Fecha 31/02/2024']), null);
});

test('groupTextItemsIntoLines agrupa por renglón y ordena de arriba a abajo, izquierda a derecha', () => {
  const lines = groupTextItemsIntoLines([
    { str: '76.2', x: 300, y: 500, width: 20, page: 1 },
    { str: 'Weight', x: 40, y: 501, width: 30, page: 1 },
    { str: 'Height 172cm', x: 40, y: 700, width: 60, page: 1 },
    { str: 'Page 2', x: 40, y: 800, width: 30, page: 2 },
    { str: '  ', x: 0, y: 0, width: 0, page: 1 },
  ]);
  assert.deepEqual(lines, ['Height 172cm', 'Weight 76.2', 'Page 2']);
});

test('InBody 270 (etiquetas dibujadas, solo números como texto): lee por posición', () => {
  const r = parseInBodyItems(INBODY_270_ITEMS);
  assert.equal(r.date, '2025-05-20');
  assert.deepEqual(r.values, {
    weight_kg: 70.1,
    height_cm: 158,
    skeletal_muscle_mass_kg: 24.1,
    body_fat_mass_kg: 28,
    body_fat_percent: 39.9,
    bmi: 29.8,
    total_body_water_l: 31.2,
    protein_kg: 8.3,
    minerals_kg: 2.91,
    inbody_score: 68,
    waist_hip_ratio: 0.94,
    visceral_fat_level: 12,
    // calculados
    fat_free_mass_kg: 42.1,
    bmr_kcal: 1279,
  });
  assert.deepEqual(r.derived, ['fat_free_mass_kg', 'bmr_kcal']);
});

test('InBody 270: extrae las mediciones anteriores del historial de la hoja', () => {
  const r = parseInBodyItems(INBODY_270_ITEMS);
  assert.deepEqual(r.history, [
    { date: '2025-03-14', values: { weight_kg: 71.5, skeletal_muscle_mass_kg: 23.6, body_fat_percent: 41.2 } },
  ]);
});

test('parseInBodyItems en una hoja con etiquetas de texto da lo mismo que parseInBodyLines', () => {
  const items = EN_SHEET.map((str, i) => ({ str, x: 40, y: 800 - i * 15, width: 300, page: 1, size: 9 }));
  const r = parseInBodyItems(items);
  assert.deepEqual(r.values, EXPECTED);
  assert.deepEqual(r.history, []);
});
