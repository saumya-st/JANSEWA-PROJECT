import { describe, expect, it } from 'vitest';
import { OPTIONAL_ENV_VARS, REQUIRED_ENV_VARS, getMissingEnvVars } from './env';

const complete = {
  VITE_FIREBASE_API_KEY: 'key',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo',
  VITE_FIREBASE_APP_ID: '1:123:web:abc',
};

describe('getMissingEnvVars', () => {
  it('returns nothing when every required variable is set', () => {
    expect(getMissingEnvVars(complete)).toEqual([]);
  });

  it('lists every required variable for an unconfigured build', () => {
    expect(getMissingEnvVars({})).toEqual(REQUIRED_ENV_VARS);
    expect(getMissingEnvVars(undefined)).toEqual(REQUIRED_ENV_VARS);
  });

  it('treats empty and whitespace-only values as missing', () => {
    expect(
      getMissingEnvVars({ ...complete, VITE_FIREBASE_API_KEY: '', VITE_FIREBASE_APP_ID: '  ' })
    ).toEqual(['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_APP_ID']);
  });

  it('does not require Supabase', () => {
    expect(REQUIRED_ENV_VARS).not.toEqual(expect.arrayContaining(OPTIONAL_ENV_VARS));
    expect(getMissingEnvVars({}, OPTIONAL_ENV_VARS)).toEqual(OPTIONAL_ENV_VARS);
  });
});
