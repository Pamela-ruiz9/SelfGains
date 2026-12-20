import { supabase } from './supabase';
import type { Measurement } from '../types/db';

export async function getMyMeasurements(): Promise<Measurement[]> {
  const { data, error } = await supabase
    .from('measurements')
    .select('*')
    .order('date', { ascending: true });

  if (error) throw error;
  return data as Measurement[];
}

type MeasurementChanges = Partial<Omit<Measurement, 'id' | 'user_id' | 'date' | 'created_at'>>;

function localTodayStr(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;
}

// Upserts on (user_id, date) — saving twice on the same day updates that
// day's entry instead of creating a duplicate history point. PostgREST's
// upsert only overwrites the columns present in `changes`, so a manual entry
// and an InBody import on the same day merge into one row. `date` defaults
// to today (local); the InBody import passes the sheet's test date instead.
export async function logMeasurement(changes: MeasurementChanges, date: string = localTodayStr()): Promise<Measurement> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('No hay sesión activa');

  const { data, error } = await supabase
    .from('measurements')
    .upsert({ user_id: user.id, date, ...changes }, { onConflict: 'user_id,date' })
    .select()
    .single();

  if (error) throw error;
  return data as Measurement;
}

// True when no saved measurement is newer than `date` — used to decide
// whether an imported (possibly old) InBody sheet should also refresh the
// profile snapshot, so importing last year's PDF never overwrites today's
// weight in Perfil.
export async function isLatestMeasurementDate(date: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('measurements')
    .select('date')
    .gt('date', date)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length === 0;
}
