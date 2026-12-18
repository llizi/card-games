import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.{test,spec}.?(c|m)[jt]s?(x)'],
    exclude: [
      '**/node_modules/**',
      '**/.git/**',
      'dist/**',
      '.agents/**',
      'tests/e2e/browser/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
});
