// Build-time configuration check. Vite inlines VITE_* variables when the
// bundle is built, so a deployment built without them cannot start Firebase.
// main.jsx checks this before loading the app and shows ConfigError instead
// of a blank page.

export const REQUIRED_ENV_VARS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
];

// Image uploads are disabled, not fatal, when these are missing.
export const OPTIONAL_ENV_VARS = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];

const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export const getMissingEnvVars = (env, names = REQUIRED_ENV_VARS) =>
  names.filter((name) => isBlank(env?.[name]));
