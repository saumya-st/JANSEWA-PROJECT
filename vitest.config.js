import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // functions/*.test.js cover the Cloud Function's pure helpers (no deps).
    include: ['src/**/*.test.{js,jsx}', 'functions/*.test.js'],
    setupFiles: ['./src/test/setup.js'],
  },
});
