import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

const load = async (env) => {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return {
    config: await import('./config'),
    upload: await import('../utils/supabaseImageUpload'),
  };
};

describe('Supabase without credentials', () => {
  it('does not throw at import and disables the client', async () => {
    const { config } = await load({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' });
    expect(config.isSupabaseConfigured).toBe(false);
    expect(config.supabase).toBeNull();
  });

  it('rejects uploads with a clear message and skips deletes', async () => {
    const { upload } = await load({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' });
    const file = new File(['x'], 'a.png', { type: 'image/png' });

    await expect(upload.uploadImageToSupabase(file, 'uid')).rejects.toThrow(
      /Image storage is not configured/
    );
    await expect(upload.deleteImageFromSupabase('uid/a.png')).resolves.toBe(false);
  });
});

describe('Supabase with credentials', () => {
  it('creates a client', async () => {
    const { config } = await load({
      VITE_SUPABASE_URL: 'https://example.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'anon-key',
    });
    expect(config.isSupabaseConfigured).toBe(true);
    expect(typeof config.supabase.storage.from).toBe('function');
  });
});
