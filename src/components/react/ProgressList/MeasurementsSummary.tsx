import type { ComponentType } from 'react';
import type { Measurement } from '../../../types/db';
import type { Dictionary } from '../../../i18n/es';
import { bodyFatPercentFor, leanMassKgFor } from '../../../lib/bodyComposition';
import GlowTile from '../Shared/GlowTile';
import {
  ScaleIcon,
  TapeMeasureIcon,
  DropletIcon,
  MuscleIcon,
  FlameIcon,
  WaveIcon,
  LayersIcon,
  TrophyIcon,
  GLOW_PALETTE,
} from '../../../lib/progressIcons';

type MeasurementFieldLabelKey = keyof Dictionary['progreso']['measurementsSummary']['fields'];

// Campos que se muestran como tarjeta. Tipado por las keys reales (no
// `keyof Measurement` suelto) para que TypeScript obligue a darle ícono a
// cualquier campo nuevo que se agregue — de lo contrario un campo sin ícono
// compilaría igual y rompería el render en tiempo de ejecución.
type DisplayKey =
  | 'weight_kg'
  | 'waist_cm'
  | 'hip_cm'
  | 'neck_cm'
  | 'arm_cm'
  | 'leg_cm'
  | 'skeletal_muscle_mass_kg'
  | 'body_fat_mass_kg'
  | 'visceral_fat_level'
  | 'bmr_kcal'
  | 'total_body_water_l'
  | 'bmi'
  | 'protein_kg'
  | 'minerals_kg'
  | 'waist_hip_ratio'
  | 'ecw_tbw_ratio'
  | 'inbody_score';

// Sin estatura a propósito: no cambia para un adulto, así que no tiene
// sentido como tarjeta de progreso en el tiempo — sigue existiendo como
// campo en Perfil, solo se saca de acá.
// `labelKey` (not a hardcoded label) so both this component and
// ProgressList — which needs the label too, for MeasurementsChart — can
// resolve the translated text from whichever locale's `t` they were
// handed, instead of duplicating the copy.
// `group: 'inbody'` = métricas de bioimpedancia (solo existen si se importó
// un PDF InBody); se muestran después del % de grasa y la masa magra.
export const MEASUREMENT_DISPLAY_FIELDS: {
  key: DisplayKey;
  labelKey: MeasurementFieldLabelKey;
  unit: string;
  group: 'basic' | 'inbody';
}[] = [
  { key: 'weight_kg', labelKey: 'weight', unit: 'kg', group: 'basic' },
  { key: 'waist_cm', labelKey: 'waist', unit: 'cm', group: 'basic' },
  { key: 'hip_cm', labelKey: 'hip', unit: 'cm', group: 'basic' },
  { key: 'neck_cm', labelKey: 'neck', unit: 'cm', group: 'basic' },
  { key: 'arm_cm', labelKey: 'arm', unit: 'cm', group: 'basic' },
  { key: 'leg_cm', labelKey: 'leg', unit: 'cm', group: 'basic' },
  { key: 'skeletal_muscle_mass_kg', labelKey: 'skeletalMuscle', unit: 'kg', group: 'inbody' },
  { key: 'body_fat_mass_kg', labelKey: 'bodyFatMass', unit: 'kg', group: 'inbody' },
  { key: 'visceral_fat_level', labelKey: 'visceralFat', unit: '', group: 'inbody' },
  { key: 'bmr_kcal', labelKey: 'bmr', unit: 'kcal', group: 'inbody' },
  { key: 'total_body_water_l', labelKey: 'bodyWater', unit: 'L', group: 'inbody' },
  { key: 'bmi', labelKey: 'bmi', unit: '', group: 'inbody' },
  { key: 'protein_kg', labelKey: 'protein', unit: 'kg', group: 'inbody' },
  { key: 'minerals_kg', labelKey: 'minerals', unit: 'kg', group: 'inbody' },
  { key: 'waist_hip_ratio', labelKey: 'waistHipRatio', unit: '', group: 'inbody' },
  { key: 'ecw_tbw_ratio', labelKey: 'ecwTbw', unit: '', group: 'inbody' },
  { key: 'inbody_score', labelKey: 'inbodyScore', unit: '', group: 'inbody' },
];

// Keys "virtuales" de las tarjetas calculadas (no son una sola columna):
// ProgressList las usa para armar la gráfica correspondiente.
export const BODY_FAT_KEY = 'body_fat_percent';
export const LEAN_MASS_KEY = 'lean_mass';

const FIELD_ICON: Record<DisplayKey, ComponentType<{ className?: string }>> = {
  weight_kg: ScaleIcon,
  waist_cm: TapeMeasureIcon,
  hip_cm: TapeMeasureIcon,
  neck_cm: TapeMeasureIcon,
  arm_cm: TapeMeasureIcon,
  leg_cm: TapeMeasureIcon,
  skeletal_muscle_mass_kg: MuscleIcon,
  body_fat_mass_kg: DropletIcon,
  visceral_fat_level: DropletIcon,
  bmr_kcal: FlameIcon,
  total_body_water_l: WaveIcon,
  bmi: ScaleIcon,
  protein_kg: LayersIcon,
  minerals_kg: LayersIcon,
  waist_hip_ratio: TapeMeasureIcon,
  ecw_tbw_ratio: WaveIcon,
  inbody_score: TrophyIcon,
};

interface Props {
  latest: Measurement | null;
  sex: 'femenino' | 'masculino' | null;
  selected: string | null;
  onSelect: (key: string | null) => void;
  t: Dictionary['progreso']['measurementsSummary'];
}

export default function MeasurementsSummary({ latest, sex, selected, onSelect, t }: Props) {
  if (!latest) return null;
  const available = MEASUREMENT_DISPLAY_FIELDS.filter(({ key }) => latest[key] !== null && latest[key] !== undefined);
  const basic = available.filter((f) => f.group === 'basic');
  const inbody = available.filter((f) => f.group === 'inbody');

  const bodyFat = bodyFatPercentFor(latest, sex);
  const leanMass = leanMassKgFor(latest, sex);

  if (available.length === 0 && bodyFat === null) return null;

  let colorIndex = 0;
  const nextColor = () => GLOW_PALETTE[colorIndex++ % GLOW_PALETTE.length];
  const toggle = (key: string) => onSelect(selected === key ? null : key);

  const renderField = ({ key, labelKey, unit }: (typeof MEASUREMENT_DISPLAY_FIELDS)[number]) => {
    const Icon = FIELD_ICON[key];
    return (
      <GlowTile
        key={key}
        icon={<Icon className="h-5 w-5" />}
        color={nextColor()}
        label={t.fields[labelKey]}
        value={
          <>
            {latest[key]} {unit && <span className="text-sm text-paper-dim">{unit}</span>}
          </>
        }
        selected={selected === key}
        onClick={() => toggle(key)}
      />
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="label-brutal text-acid">{t.title}</p>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {basic.map(renderField)}
        {bodyFat !== null && (
          <GlowTile
            icon={<DropletIcon className="h-5 w-5" />}
            color={nextColor()}
            label={t.fields.bodyFat}
            value={
              <>
                {bodyFat.value} <span className="text-sm text-paper-dim">%</span>
              </>
            }
            sub={bodyFat.measured ? t.fields.measuredSub : t.fields.estimatedSub}
            selected={selected === BODY_FAT_KEY}
            onClick={() => toggle(BODY_FAT_KEY)}
          />
        )}
        {leanMass !== null && (
          <GlowTile
            icon={<MuscleIcon className="h-5 w-5" />}
            color={nextColor()}
            label={t.fields.leanMass}
            value={
              <>
                {leanMass.value} <span className="text-sm text-paper-dim">kg</span>
              </>
            }
            sub={leanMass.measured ? t.fields.measuredSub : t.fields.estimatedSub}
            selected={selected === LEAN_MASS_KEY}
            onClick={() => toggle(LEAN_MASS_KEY)}
          />
        )}
        {inbody.map(renderField)}
      </div>
    </div>
  );
}
