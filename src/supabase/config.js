import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Supabase only stores issue photos. Without credentials the rest of the app
// still works and image uploads are switched off instead of crashing on
// createClient ("supabaseUrl is required").
export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

if (!isSupabaseConfigured) {
  console.warn('Supabase credentials not configured. Image upload is disabled.');
}

export const supabase = isSupabaseConfigured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

export const STORAGE_NOT_CONFIGURED_MESSAGE =
  'Image storage is not configured (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).';

// Bucket name for issue images
export const IMAGES_BUCKET = 'issue-images';
