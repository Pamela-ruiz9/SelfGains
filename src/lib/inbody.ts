// Parser de hojas de resultados InBody (PDF exportado desde LookinBody / la
// app de InBody). Todo corre en el navegador: el PDF nunca sale del
// dispositivo. Este archivo es lógica pura (sin imports de runtime) para que
// los tests de `tests/inbody.test.mjs` lo puedan importar directo con Node.
// La lectura del PDF en sí (pdf.js) vive en `src/lib/pdfText.ts`.
//
// No hay un formato "oficial" de texto: cada modelo (270, 570, 770, H20...)
// acomoda las secciones distinto. Por eso el parser es heurístico y la UI
// SIEMPRE muestra los valores para revisar/editar antes de guardar — ver
// docs/superpowers/specs/2026-12-12-importar-inbody-pdf-design.md.

export type InBodyMetricKey =
  | 'weight_kg'
  | 'height_cm'
  | 'skeletal_muscle_mass_kg'
  | 'body_fat_mass_kg'
  | 'body_fat_percent'
  | 'fat_free_mass_kg'
  | 'total_body_water_l'
  | 'protein_kg'
  | 'minerals_kg'
  | 'bmi'
  | 'visceral_fat_level'
  | 'bmr_kcal'
  | 'waist_hip_ratio'
  | 'ecw_tbw_ratio'
  | 'inbody_score';

export type InBodyValues = Partial<Record<InBodyMetricKey, number>>;

export interface InBodyParseResult {
  // YYYY-MM-DD, o null si no se encontró una fecha de prueba.
  date: string | null;
  values: InBodyValues;
  // Métricas que no venían en el PDF y se calcularon a partir de otras
  // (ej. masa libre de grasa = peso − masa grasa). La UI las marca.
  derived: InBodyMetricKey[];
}

interface MetricSpec {
  key: InBodyMetricKey;
  // Se matchean contra el texto ya normalizado (minúsculas, sin acentos).
  labels: RegExp[];
  // Rango fisiológicamente plausible — un número fuera de esto casi seguro
  // es basura del layout (un tick de escala, un número de página).
  min: number;
  max: number;
  mass?: boolean; // en kg; se convierte si la hoja está en libras
}

// El orden importa solo para desempatar dos etiquetas que matchean en la
// misma posición (no debería pasar con estas).
const METRICS: MetricSpec[] = [
  {
    key: 'weight_kg',
    labels: [
      /(?<!target )(?<!ideal )(?<!standard )\bweight\b(?! ?control)(?! ?history)/g,
      /(?<!control de )(?<!control del )\bpeso\b(?! ?objetivo)(?! ?ideal)(?! ?estandar)(?! ?meta)/g,
    ],
    min: 20,
    max: 350,
    mass: true,
  },
  {
    key: 'height_cm',
    labels: [/\bheight\b/g, /\bestatura\b/g, /\baltura\b/g, /\btalla\b/g],
    min: 100,
    max: 250,
  },
  {
    key: 'skeletal_muscle_mass_kg',
    labels: [
      /\bskeletal muscle mass\b/g,
      /\bsmm\b/g,
      /\bmasa (?:del? )?musc(?:ulo|ular) esquel[e]tic[oa]\b/g,
      /\bmme\b/g,
    ],
    min: 5,
    max: 100,
    mass: true,
  },
  {
    key: 'body_fat_mass_kg',
    labels: [/\bbody fat mass\b/g, /\bmasa (?:de )?grasa(?: corporal)?\b/g, /\bmgc\b/g],
    min: 0.5,
    max: 250,
    mass: true,
  },
  {
    key: 'body_fat_percent',
    labels: [
      /\bpercent body fat\b/g,
      /\bpbf\b/g,
      /\bporcentaje de grasa(?: corporal)?\b/g,
      /\bpgc\b/g,
      /% (?:de )?grasa corporal/g,
    ],
    min: 2,
    max: 75,
  },
  {
    key: 'fat_free_mass_kg',
    labels: [/\bfat free mass\b/g, /\bmasa libre de grasa\b/g, /\bmlg\b/g],
    min: 15,
    max: 200,
    mass: true,
  },
  {
    key: 'total_body_water_l',
    labels: [/\btotal body water\b/g, /\bagua corporal total\b/g, /\btbw\b(?! ?\/)/g, /\bact\b(?! ?\/)/g],
    min: 10,
    max: 120,
  },
  {
    key: 'protein_kg',
    labels: [/\bprotein\b/g, /\bproteinas?\b/g],
    min: 2,
    max: 40,
    mass: true,
  },
  {
    key: 'minerals_kg',
    labels: [/\bminerals?\b/g, /\bminerales\b/g],
    min: 0.5,
    max: 12,
    mass: true,
  },
  {
    key: 'bmi',
    labels: [/\bbmi\b/g, /\bimc\b/g, /\bbody mass index\b/g, /\bindice de masa corporal\b/g],
    min: 10,
    max: 80,
  },
  {
    key: 'visceral_fat_level',
    labels: [/\bvisceral fat level\b/g, /\bnivel de grasa visceral\b/g],
    min: 1,
    max: 30,
  },
  {
    key: 'bmr_kcal',
    labels: [/\bbasal metabolic rate\b/g, /\bbmr\b/g, /\btasa metabolica basal\b/g, /\btmb\b/g],
    min: 600,
    max: 5000,
  },
  {
    key: 'waist_hip_ratio',
    labels: [
      /\bwaist[- ]hip ratio\b/g,
      /\b(?:indice|relacion) cintura[- ]cadera\b/g,
      /\bicc\b/g,
      /\bwhr\b/g,
    ],
    min: 0.5,
    max: 1.5,
  },
  {
    key: 'ecw_tbw_ratio',
    labels: [/\becw ?\/ ?tbw\b/g, /\becw ratio\b/g, /\baec ?\/ ?act\b/g],
    min: 0.3,
    max: 0.5,
  },
  {
    key: 'inbody_score',
    labels: [/\binbody score\b/g, /\b(?:puntuacion|puntaje) inbody\b/g],
    min: 10,
    max: 110,
  },
];

export const INBODY_METRIC_KEYS: InBodyMetricKey[] = METRICS.map((m) => m.key);

const LB_TO_KG = 0.45359237;

export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[ \t]/g, ' ')
    .replace(/[～〜]/g, '~')
    .replace(/ {2,}/g, ' ');
}

// Rangos normales impresos al lado de cada valor ("(55.8~75.5)", "0.80-0.90")
// — se borran antes de buscar el número para no confundir un extremo del
// rango con el valor medido.
const RANGE_RE = /\(?\s*\d+(?:[.,]\d+)?\s*(?:~|-|–)\s*\d+(?:[.,]\d+)?\s*\)?/g;
const NUMBER_RE = /\d{1,3}(?:,\d{3})+(?![.,]?\d)|\d+(?:[.,]\d+)?/g;

// Interpretaciones posibles de un número impreso, en orden de preferencia.
// "1,580" puede ser mil quinientos ochenta (inglés) o 1.58 (español);
// "1.580" al revés. Se prueban ambas y gana la primera que cae en el rango
// plausible de la métrica.
function numberCandidates(raw: string): number[] {
  if (/^\d{1,3}(?:,\d{3})+$/.test(raw)) {
    return [Number(raw.replace(/,/g, '')), Number(raw.replace(',', '.'))];
  }
  if (/^\d{1,3}\.\d{3}$/.test(raw)) return [Number(raw), Number(raw.replace('.', ''))];
  return [Number(raw.replace(',', '.'))];
}

// Quita la corrida más larga de números estrictamente crecientes (≥5): son
// los ticks de las barras de "Muscle-Fat Analysis"/"Obesity Analysis"
// ("55 70 85 100 115 ... 72.3"). El valor medido viene después de la escala
// y casi nunca la continúa en orden creciente.
function dropScaleTicks<T extends { n: number }>(nums: T[]): T[] {
  let bestStart = -1;
  let bestLen = 0;
  let start = 0;
  for (let i = 1; i <= nums.length; i++) {
    if (i === nums.length || nums[i].n <= nums[i - 1].n) {
      const len = i - start;
      if (len > bestLen) {
        bestLen = len;
        bestStart = start;
      }
      start = i;
    }
  }
  if (bestLen < 5) return nums;
  return [...nums.slice(0, bestStart), ...nums.slice(bestStart + bestLen)];
}

interface LabelHit {
  spec: MetricSpec;
  start: number;
  end: number;
}

function findLabelHits(line: string): LabelHit[] {
  const hits: LabelHit[] = [];
  for (const spec of METRICS) {
    for (const re of spec.labels) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        hits.push({ spec, start: m.index, end: m.index + m[0].length });
      }
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  // Descarta matches contenidos dentro de otro más largo (ej. "weight" dentro
  // de nada, pero "grasa corporal" dentro de "porcentaje de grasa corporal").
  const result: LabelHit[] = [];
  for (const h of hits) {
    const last = result[result.length - 1];
    if (last && h.start < last.end) continue;
    result.push(h);
  }
  return result;
}

function valueFromSegment(spec: MetricSpec, segment: string): number | null {
  const isLb = spec.mass === true && /\blbs?\b/.test(segment);
  let text = segment.replace(/\((?:kg|lbs?|l|%|cm|kcal|kg\/m2|kg\/m²)\)/g, ' ');
  if (spec.key === 'height_cm') {
    const ftIn = text.match(/(\d)\s*(?:ft|')\s*(\d+(?:[.,]\d+)?)\s*(?:in|")/);
    if (ftIn) {
      const cm = (Number(ftIn[1]) * 12 + Number(ftIn[2].replace(',', '.'))) * 2.54;
      return Math.round(cm * 10) / 10;
    }
  }
  // "78/100 points" → nos quedamos con 78.
  text = text.replace(/\/\s*100\b/g, ' ');
  text = text.replace(RANGE_RE, ' ');
  const tokens = text.match(NUMBER_RE) ?? [];
  // La detección de ticks de escala usa la interpretación principal.
  const primary = tokens.map((raw) => numberCandidates(raw)[0]);
  const keep = new Set(dropScaleTicks(primary.map((n, i) => ({ n, i }))).map((x) => x.i));
  for (let i = 0; i < tokens.length; i++) {
    if (!keep.has(i)) continue;
    for (const raw of numberCandidates(tokens[i])) {
      const n = isLb ? Math.round(raw * LB_TO_KG * 10) / 10 : raw;
      if (Number.isFinite(n) && n >= spec.min && n <= spec.max) return n;
    }
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function validDate(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function dateFromLine(line: string): string | null {
  const ymd = line.match(/\b(\d{4})[./-](\d{1,2})[./-](\d{1,2})\b/);
  if (ymd) return validDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  const dmy = line.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    const y = Number(dmy[3]);
    // Ambiguo: se asume día/mes (formato de LookinBody en español) salvo que
    // el segundo número no pueda ser un mes.
    return b > 12 ? validDate(y, a, b) : validDate(y, b, a);
  }
  return null;
}

export function findTestDate(lines: string[]): string | null {
  const normalized = lines.map(normalizeText);
  const labeled = normalized.find((l) => /(test date|fecha|date|datum)/.test(l) && dateFromLine(l));
  if (labeled) return dateFromLine(labeled);
  for (const l of normalized) {
    const d = dateFromLine(l);
    if (d) return d;
  }
  return null;
}

// `lines`: el texto del PDF ya agrupado en renglones, de arriba hacia abajo
// (ver `groupTextItemsIntoLines`). Para cada métrica gana el primer renglón
// que tenga un valor plausible después de su etiqueta.
export function parseInBodyLines(lines: string[]): InBodyParseResult {
  const values: InBodyValues = {};
  for (const rawLine of lines) {
    const line = normalizeText(rawLine);
    const hits = findLabelHits(line);
    hits.forEach((hit, i) => {
      if (values[hit.spec.key] !== undefined) return;
      const segEnd = i + 1 < hits.length ? hits[i + 1].start : line.length;
      const v = valueFromSegment(hit.spec, line.slice(hit.end, segEnd));
      if (v !== null) values[hit.spec.key] = v;
    });
  }

  const derived: InBodyMetricKey[] = [];
  const w = values.weight_kg;
  const bfm = values.body_fat_mass_kg;
  if (values.fat_free_mass_kg === undefined && w !== undefined && bfm !== undefined && bfm < w) {
    values.fat_free_mass_kg = Math.round((w - bfm) * 10) / 10;
    derived.push('fat_free_mass_kg');
  }
  if (values.body_fat_percent === undefined && w !== undefined && bfm !== undefined && bfm < w) {
    values.body_fat_percent = Math.round((bfm / w) * 1000) / 10;
    derived.push('body_fat_percent');
  }
  if (values.bmi === undefined && w !== undefined && values.height_cm !== undefined) {
    const h = values.height_cm / 100;
    values.bmi = Math.round((w / (h * h)) * 10) / 10;
    derived.push('bmi');
  }

  return { date: findTestDate(lines), values, derived };
}

export interface PositionedText {
  str: string;
  x: number;
  y: number;
  width: number;
  page: number;
}

// pdf.js devuelve fragmentos de texto sueltos con coordenadas (y crece hacia
// arriba). Los agrupa en renglones visuales: mismo page + y parecida,
// ordenados de izquierda a derecha, y los renglones de arriba hacia abajo.
export function groupTextItemsIntoLines(items: PositionedText[], yTolerance = 3): string[] {
  const sorted = items
    .filter((it) => it.str.trim() !== '')
    .sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const rows: PositionedText[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && row[0].page === it.page && Math.abs(row[0].y - it.y) <= yTolerance) {
      row.push(it);
    } else {
      rows.push([it]);
    }
  }
  return rows.map((row) =>
    row
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str.trim())
      .join(' ')
  );
}
