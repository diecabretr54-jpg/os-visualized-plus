import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabase: SupabaseClient | null = url && anonKey ? createClient(url, anonKey) : null

export type ProgressState = {
  cpuAlgo: string
  quantum: number
  pageAlgo: string
  frameCount: number
  refInput: string
  diskAlgo: string
  diskInput: string
  diskStart: number
  activeEra: number
}

const TABLE = 'os_visualized_progress'

export async function loadProgress(userKey: string): Promise<ProgressState | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from(TABLE)
    .select('state')
    .eq('user_key', userKey)
    .maybeSingle()
  if (error || !data) return null
  return (data.state as ProgressState) ?? null
}

export async function saveProgress(userKey: string, state: ProgressState): Promise<string | null> {
  if (!supabase) return 'Supabase no está configurado (.env).'
  const { error } = await supabase
    .from(TABLE)
    .upsert({ user_key: userKey, state, updated_at: new Date().toISOString() }, { onConflict: 'user_key' })
  return error ? error.message : null
}
