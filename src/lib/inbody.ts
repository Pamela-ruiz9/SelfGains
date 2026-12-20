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
  // Mediciones anteriores que la propia hoja trae en su sección "Historial
  // de Composición Corporal" (peso, músculo esquelético, % grasa), sin la
  // de `date`. Ordenadas de la más vieja a la más nueva.
  history: { date: string; values: InBodyValues }[];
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

function labelValues(lines: string[]): InBodyValues {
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
  return values;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

// Completa (sin pisar) métricas que se pueden calcular de otras. Muta
// `values` y devuelve qué keys se calcularon.
function deriveMissing(values: InBodyValues): InBodyMetricKey[] {
  const derived: InBodyMetricKey[] = [];
  const w = values.weight_kg;
  const bfm = values.body_fat_mass_kg;
  if (values.fat_free_mass_kg === undefined && w !== undefined && bfm !== undefined && bfm < w) {
    values.fat_free_mass_kg = round1(w - bfm);
    derived.push('fat_free_mass_kg');
  }
  if (values.body_fat_percent === undefined && w !== undefined && bfm !== undefined && bfm < w) {
    values.body_fat_percent = round1((bfm / w) * 100);
    derived.push('body_fat_percent');
  }
  if (values.bmi === undefined && w !== undefined && values.height_cm !== undefined) {
    const h = values.height_cm / 100;
    values.bmi = round1(w / (h * h));
    derived.push('bmi');
  }
  // Fórmula de Katch-McArdle — la misma que usa InBody para su "Basal
  // Metabolic Rate" (370 + 21.6 × masa libre de grasa).
  if (values.bmr_kcal === undefined && values.fat_free_mass_kg !== undefined) {
    values.bmr_kcal = Math.round(370 + 21.6 * values.fat_free_mass_kg);
    derived.push('bmr_kcal');
  }
  return derived;
}

// `lines`: el texto del PDF ya agrupado en renglones, de arriba hacia abajo
// (ver `groupTextItemsIntoLines`). Para cada métrica gana el primer renglón
// que tenga un valor plausible después de su etiqueta. Sirve para hojas
// cuyas etiquetas son texto (LookinBody, InBody 570/770 exportados).
export function parseInBodyLines(lines: string[]): InBodyParseResult {
  const values = labelValues(lines);
  const derived = deriveMissing(values);
  return { date: findTestDate(lines), values, derived, history: [] };
}

// Punto de entrada principal: combina la lectura por etiquetas con la
// lectura por posición (`templateValues`), que cubre las hojas donde las
// etiquetas son parte del dibujo de la plantilla y solo los números son
// texto (ej. InBody 270). La lectura por etiquetas tiene prioridad.
export function parseInBodyItems(items: PositionedText[]): InBodyParseResult {
  const lines = groupTextItemsIntoLines(items);
  const values = labelValues(lines);
  const firstPage = items.filter((it) => it.page === 1);
  const fromTemplate = templateValues(firstPage);
  for (const key of Object.keys(fromTemplate) as InBodyMetricKey[]) {
    if (values[key] === undefined) values[key] = fromTemplate[key];
  }
  const derived = deriveMissing(values);
  const date = findTestDate(lines);
  const history = templateHistory(firstPage).filter((h) => h.date !== date);
  return { date, values, derived, history };
}

export interface PositionedText {
  str: string;
  x: number;
  y: number;
  width: number;
  page: number;
  // Tamaño de fuente aproximado (pdf.js: escala de la matriz de transformación).
  size?: number;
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

// ---------------------------------------------------------------------------
// Lectura por posición (plantilla InBody: etiquetas dibujadas, números texto)
// ---------------------------------------------------------------------------
// Coordenadas de pdf.js: `y` crece hacia arriba, así que "debajo" = y menor.
// Todo es relativo a anclas que SÍ son texto (unidades, escalas de barras,
// "kcal") para tolerar distintos tamaños/márgenes de página.

const NUMERIC_RE = /^-?\s*\d+(?:[.,]\d+)?$/;

function numericValue(it: PositionedText): number | null {
  const s = it.str.trim();
  if (!NUMERIC_RE.test(s)) return null;
  return Number(s.replace(/\s/g, '').replace(',', '.'));
}

const centerX = (it: PositionedText) => it.x + it.width / 2;
const sizeOf = (it: PositionedText) => it.size ?? 10;

interface TickRow {
  y: number;
  ticks: number[];
  minX: number;
  maxX: number;
  items: Set<PositionedText>;
}

// Escalas de las barras: ≥8 números en el mismo renglón, crecientes de
// izquierda a derecha.
function findTickRows(items: PositionedText[]): TickRow[] {
  const numeric = items.filter((it) => numericValue(it) !== null);
  const rows: PositionedText[][] = [];
  for (const it of [...numeric].sort((a, b) => b.y - a.y)) {
    const row = rows.find((r) => Math.abs(r[0].y - it.y) <= 1.5);
    if (row) row.push(it);
    else rows.push([it]);
  }
  const result: TickRow[] = [];
  for (const row of rows) {
    if (row.length < 8) continue;
    row.sort((a, b) => a.x - b.x);
    const ticks = row.map((it) => numericValue(it)!);
    if (!ticks.every((t, i) => i === 0 || t > ticks[i - 1])) continue;
    result.push({
      y: row[0].y,
      ticks,
      minX: row[0].x,
      maxX: row[row.length - 1].x + row[row.length - 1].width,
      items: new Set(row),
    });
  }
  return result.sort((a, b) => b.y - a.y);
}

const startsWith = (ticks: number[], prefix: number[]) => prefix.every((p, i) => ticks[i] === p);

function templateValues(items: PositionedText[]): InBodyValues {
  const values: InBodyValues = {};
  const tickRows = findTickRows(items);
  const tickItems = new Set(tickRows.flatMap((r) => [...r.items]));
  const candidates = items.filter((it) => !tickItems.has(it) && numericValue(it) !== null);

  const put = (key: InBodyMetricKey, v: number | null | undefined) => {
    const spec = METRICS.find((m) => m.key === key)!;
    if (v === null || v === undefined || values[key] !== undefined) return;
    if (v >= spec.min && v <= spec.max) values[key] = v;
  };

  // 1. Barras de "Análisis Músculo-Grasa" y "Análisis de Obesidad": el
  //    valor es el número que queda justo debajo de su escala.
  const valueBelow = (row: TickRow) =>
    candidates
      .filter((it) => it.y < row.y - 1 && it.y > row.y - 20 && it.x > row.minX - 10 && it.x < row.maxX + 30)
      .sort((a, b) => b.y - a.y)[0];
  tickRows.forEach((row, i) => {
    const v = numericValue(valueBelow(row) ?? { str: '', x: 0, y: 0, width: 0, page: 1 });
    if (startsWith(row.ticks, [55, 70, 85])) put('weight_kg', v);
    else if (startsWith(row.ticks, [70, 80, 90])) put('skeletal_muscle_mass_kg', v);
    else if (startsWith(row.ticks, [40, 60, 80])) put('body_fat_mass_kg', v);
    else if (startsWith(row.ticks, [10, 15, 18.5])) {
      put('bmi', v);
      // La escala de % de grasa (distinta según sexo) es la que sigue a la del IMC.
      const pbfRow = tickRows[i + 1];
      if (pbfRow && row.y - pbfRow.y < 40) {
        const pv = numericValue(valueBelow(pbfRow) ?? { str: '', x: 0, y: 0, width: 0, page: 1 });
        put('body_fat_percent', pv);
      }
    }
  });

  // 2. Tabla "Análisis de Composición Corporal": columna de unidades que
  //    arranca con (L) — agua, proteína, minerales, masa grasa, peso.
  const lUnit = items.find((it) => it.str.trim() === '(L)');
  if (lUnit) {
    const units = items
      .filter((it) => /^\((?:kg|lbs?|l)\)$/i.test(it.str.trim()) && Math.abs(it.x - lUnit.x) < 8 && it.y <= lUnit.y)
      .sort((a, b) => b.y - a.y)
      .slice(0, 5);
    const keys: InBodyMetricKey[] = ['total_body_water_l', 'protein_kg', 'minerals_kg', 'body_fat_mass_kg', 'weight_kg'];
    units.forEach((unit, i) => {
      const valueItem = candidates
        .filter((it) => it.x > unit.x && it.x < unit.x + 70 && Math.abs(it.y - unit.y) < 3)
        .sort((a, b) => a.x - b.x)[0];
      let v = valueItem ? numericValue(valueItem) : null;
      if (v !== null && /lb/i.test(unit.str)) v = round1(v * LB_TO_KG);
      put(keys[i], v);
    });
  }

  // 3. Estatura del encabezado: "150cm".
  for (const it of items) {
    const m = it.str.trim().match(/^(\d{2,3}(?:[.,]\d)?)\s?cm$/i);
    if (m) put('height_cm', Number(m[1].replace(',', '.')));
  }

  // 4. Puntaje InBody: el número con la fuente más grande de la hoja.
  const biggest = [...candidates].sort((a, b) => sizeOf(b) - sizeOf(a))[0];
  if (biggest && sizeOf(biggest) >= 14) put('inbody_score', numericValue(biggest));

  // 5. Relación cintura-cadera: escala de 2 números (ej. "0.75 0.85") con el
  //    valor debajo; el nivel de grasa visceral es el siguiente entero de esa
  //    misma columna hacia abajo.
  const small = candidates.filter((it) => {
    const v = numericValue(it)!;
    return v > 0.6 && v < 1.1 && sizeOf(it) < 8;
  });
  for (const a of small) {
    const b = small.find((o) => o !== a && Math.abs(o.y - a.y) < 1 && o.x > a.x && o.x - a.x < 40);
    if (!b) continue;
    const whr = candidates
      .filter((it) => it !== a && it !== b && sizeOf(it) >= 8 && it.y < a.y && it.y > a.y - 20 && Math.abs(it.x - a.x) < 120)
      .sort((p, q) => q.y - p.y)[0];
    if (!whr) continue;
    put('waist_hip_ratio', numericValue(whr));
    const visceral = candidates
      .filter((it) => {
        const v = numericValue(it)!;
        return Number.isInteger(v) && it.y < whr.y - 5 && it.y > whr.y - 70 && Math.abs(centerX(it) - centerX(whr)) < 60;
      })
      .sort((p, q) => q.y - p.y)[0];
    if (visceral) put('visceral_fat_level', numericValue(visceral));
    break;
  }

  return values;
}

// "26.09.25." en el historial = año.mes.día con año de 2 dígitos.
function shortDate(s: string): string | null {
  const m = s.trim().match(/^(\d{2})\.(\d{2})\.(\d{2})\.?$/);
  return m ? validDate(2000 + Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

// Sección "Historial de Composición Corporal": filas (kg) peso, (kg) músculo
// esquelético y (%) grasa; una columna por fecha, con la fecha abajo.
function templateHistory(items: PositionedText[]): { date: string; values: InBodyValues }[] {
  const dates = items
    .map((it) => ({ it, date: shortDate(it.str) }))
    .filter((d): d is { it: PositionedText; date: string } => d.date !== null);
  if (dates.length === 0) return [];
  const dateY = Math.max(...dates.map((d) => d.it.y));
  const pctUnit = items
    .filter((it) => it.str.trim() === '(%)' && it.y > dateY && it.y < dateY + 60)
    .sort((a, b) => a.y - b.y)[0];
  if (!pctUnit) return [];
  const units = items
    .filter((it) => /^\((?:kg|%)\)$/.test(it.str.trim()) && Math.abs(it.x - pctUnit.x) < 6 && it.y >= pctUnit.y && it.y < dateY + 150)
    .sort((a, b) => b.y - a.y);
  if (units.length !== 3) return [];
  const keys: InBodyMetricKey[] = ['weight_kg', 'skeletal_muscle_mass_kg', 'body_fat_percent'];
  const numbers = items.filter((it) => numericValue(it) !== null && sizeOf(it) >= 8);

  return dates
    .map(({ it: dateItem, date }) => {
      const values: InBodyValues = {};
      units.forEach((unit, i) => {
        const v = numbers
          .filter((n) => Math.abs(centerX(n) - centerX(dateItem)) < 15 && Math.abs(n.y - unit.y) < 12)
          .sort((a, b) => Math.abs(a.y - unit.y) - Math.abs(b.y - unit.y))[0];
        const spec = METRICS.find((m) => m.key === keys[i])!;
        const num = v ? numericValue(v) : null;
        if (num !== null && num >= spec.min && num <= spec.max) values[keys[i]] = num;
      });
      return { date, values };
    })
    .filter((h) => Object.keys(h.values).length > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}
