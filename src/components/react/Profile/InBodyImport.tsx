import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { INBODY_METRIC_KEYS, parseInBodyItems, type InBodyMetricKey, type InBodyParseResult } from '../../../lib/inbody';
import { extractPdfItems } from '../../../lib/pdfText';
import { isLatestMeasurementDate, logMeasurement } from '../../../lib/measurements';
import { upsertProfile } from '../../../lib/profile';
import type { Dictionary } from '../../../i18n';

type Phase = 'idle' | 'reading' | 'review' | 'saving';

function localTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Importa una hoja InBody en PDF: lee el texto en el navegador, extrae las
// métricas (src/lib/inbody.ts) y SIEMPRE muestra un paso de revisión
// editable antes de guardar — el parser es heurístico y cada modelo de
// InBody acomoda la hoja distinto, así que nada se guarda sin que el usuario
// lo vea. `onProfileUpdated` avisa al formulario de Perfil cuando la
// importación también actualizó el snapshot de peso/estatura.
export default function InBodyImport({
  t,
  onProfileUpdated,
}: {
  t: Dictionary['perfil']['inbody'];
  onProfileUpdated?: (changes: { weight_kg?: number; height_cm?: number }) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [values, setValues] = useState<Record<InBodyMetricKey, string>>(
    () => Object.fromEntries(INBODY_METRIC_KEYS.map((k) => [k, ''])) as Record<InBodyMetricKey, string>
  );
  const [derived, setDerived] = useState<Set<InBodyMetricKey>>(new Set());
  const [foundCount, setFoundCount] = useState(0);
  const [date, setDate] = useState(localTodayStr());
  const [history, setHistory] = useState<InBodyParseResult['history']>([]);
  const [importHistory, setImportHistory] = useState(true);

  function reset() {
    setPhase('idle');
    setDerived(new Set());
    if (fileInput.current) fileInput.current.value = '';
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSavedMessage(null);
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError(t.notPdf);
      reset();
      return;
    }
    setPhase('reading');
    try {
      const items = await extractPdfItems(file);
      if (items.every((it) => it.str.trim() === '')) {
        setError(t.noText);
        reset();
        return;
      }
      const result = parseInBodyItems(items);
      const keys = Object.keys(result.values) as InBodyMetricKey[];
      if (keys.length === 0) {
        setError(t.noMetrics);
        reset();
        return;
      }
      setValues(
        Object.fromEntries(
          INBODY_METRIC_KEYS.map((k) => [k, result.values[k] !== undefined ? String(result.values[k]) : ''])
        ) as Record<InBodyMetricKey, string>
      );
      setDerived(new Set(result.derived));
      setFoundCount(keys.length - result.derived.length);
      setDate(result.date ?? localTodayStr());
      setHistory(result.history);
      setImportHistory(true);
      setPhase('review');
    } catch (err) {
      console.error('inbody pdf read failed', err);
      setError(t.readError);
      reset();
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError(t.invalidDate);
      return;
    }
    const parsed: Partial<Record<InBodyMetricKey, number>> = {};
    for (const key of INBODY_METRIC_KEYS) {
      const raw = values[key].trim().replace(',', '.');
      if (raw === '') continue;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0) {
        setError(`${t.metrics[key]}: ${t.invalidNumber}`);
        return;
      }
      parsed[key] = num;
    }
    if (Object.keys(parsed).length === 0) {
      setError(t.noMetrics);
      return;
    }

    setPhase('saving');
    try {
      // Antes de guardar: si ya hay una medición más nueva (ej. se importa
      // un PDF viejo), el snapshot de Perfil no se toca.
      const isLatest = await isLatestMeasurementDate(date);
      await logMeasurement(parsed, date);
      // Mediciones anteriores del historial de la hoja: solo se guardan los
      // valores que trae (peso, músculo, % grasa) en su propia fecha; el
      // upsert no toca las demás columnas si ese día ya tenía datos.
      if (importHistory) {
        for (const h of history) {
          if (h.date !== date) await logMeasurement(h.values, h.date);
        }
      }
      const profileChanges: { weight_kg?: number; height_cm?: number } = {};
      if (parsed.weight_kg !== undefined) profileChanges.weight_kg = parsed.weight_kg;
      if (parsed.height_cm !== undefined) profileChanges.height_cm = parsed.height_cm;
      if (isLatest && Object.keys(profileChanges).length > 0) {
        await upsertProfile(profileChanges);
        onProfileUpdated?.(profileChanges);
      }
      setSavedMessage(t.saved);
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.saveError);
      setPhase('review');
    }
  }

  const busy = phase === 'reading' || phase === 'saving';

  return (
    <div className="card-brutal flex flex-col gap-4">
      <p className="label-brutal text-acid">{t.title}</p>
      <p className="font-mono text-xs text-paper-dim">{t.description}</p>

      {phase !== 'review' && phase !== 'saving' && (
        <label className={`btn-brutal-outline self-start ${busy ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}>
          {phase === 'reading' ? t.reading : t.choose}
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            onChange={handleFile}
            disabled={busy}
            className="sr-only"
          />
        </label>
      )}

      {(phase === 'review' || phase === 'saving') && (
        <form onSubmit={handleSave} className="flex flex-col gap-4">
          <div>
            <p className="font-display text-xl text-paper">{t.reviewTitle}</p>
            <p className="font-mono text-xs text-paper-dim">
              {foundCount} {t.found}. {t.reviewHint}
            </p>
          </div>

          <label className="flex flex-col gap-2">
            <span className="label-brutal">{t.date}</span>
            <input
              type="date"
              value={date}
              max={localTodayStr()}
              onChange={(e) => setDate(e.target.value)}
              disabled={busy}
              required
              className="input-brutal"
            />
          </label>

          <div className="grid grid-cols-2 gap-4">
            {INBODY_METRIC_KEYS.map((key) => (
              <label key={key} className="flex flex-col gap-2">
                <span className="label-brutal">
                  {t.metrics[key]}
                  {derived.has(key) && <span className="ml-1 normal-case text-paper-dim">({t.derived})</span>}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  value={values[key]}
                  onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                  min={0}
                  step="any"
                  disabled={busy}
                  className="input-brutal"
                />
              </label>
            ))}
          </div>

          {history.length > 0 && (
            <label className="flex items-start gap-3 rounded-control border border-paper-dim/30 p-3">
              <input
                type="checkbox"
                checked={importHistory}
                onChange={(e) => setImportHistory(e.target.checked)}
                disabled={busy}
                className="mt-1"
              />
              <span className="flex flex-col gap-1 font-mono text-xs text-paper-dim">
                <span className="text-paper">
                  {t.historyTitle.replace('{count}', String(history.length))}
                </span>
                {history.map((h) => (
                  <span key={h.date}>
                    {h.date}:{' '}
                    {(Object.keys(h.values) as InBodyMetricKey[])
                      .map((k) => `${t.metrics[k]} ${h.values[k]}`)
                      .join(' · ')}
                  </span>
                ))}
              </span>
            </label>
          )}

          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={busy} className="btn-brutal">
              {phase === 'saving' ? t.saving : t.save}
            </button>
            <button type="button" onClick={reset} disabled={busy} className="btn-brutal-outline">
              {t.cancel}
            </button>
          </div>
        </form>
      )}

      {error && <p className="border-l border-blood pl-3 font-mono text-sm text-blood">{error}</p>}
      {savedMessage && <p className="border-l border-acid pl-3 font-mono text-sm text-acid">{savedMessage}</p>}
    </div>
  );
}
