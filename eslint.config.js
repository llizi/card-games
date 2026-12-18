import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import { reactRefresh } from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const PURE_DOMAIN_FORBIDDEN_GLOBALS = [
  { name: 'window', message: 'Pure domain modules must not access DOM globals.' },
  { name: 'document', message: 'Pure domain modules must not access DOM globals.' },
  { name: 'localStorage', message: 'Pure domain modules must not access browser storage.' },
  { name: 'sessionStorage', message: 'Pure domain modules must not access browser storage.' },
  { name: 'setTimeout', message: 'Pure domain modules must not depend on timers.' },
  { name: 'setInterval', message: 'Pure domain modules must not depend on timers.' },
  { name: 'requestAnimationFrame', message: 'Pure domain modules must not depend on browser timers.' },
  { name: 'fetch', message: 'Pure domain modules must not perform network I/O.' },
];

const NO_MATH_RANDOM_RULE = [
  'error',
  {
    object: 'Math',
    property: 'random',
    message: 'Use deterministic seeded PRNG from src/shared/prng.ts instead of Math.random().',
  },
];

export default defineConfig([
  globalIgnores([
    'dist/**',
    '.agents/**',
    'node_modules/**',
    'playwright-report/**',
    'test-results/**',
    'coverage/**',
  ]),

  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: globals.node,
    },
  },

  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
    },
  },

  {
    files: ['src/main.tsx', 'src/App.tsx', 'src/ui/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite()],
    languageOptions: {
      globals: globals.browser,
    },
  },

  {
    files: ['vite.config.ts', 'vitest.config.ts', 'playwright.config.ts', 'tests/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.node,
    },
  },

  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', ...PURE_DOMAIN_FORBIDDEN_GLOBALS],
      'no-restricted-properties': NO_MATH_RANDOM_RULE,
      'no-restricted-imports': [
        'error',
        {
          paths: ['react', 'react-dom'],
          patterns: [
            'react/*',
            'react-dom/*',
            '**/App',
            '**/App.*',
            '**/main',
            '**/main.*',
            '**/engine/**',
            '**/engine',
            '**/ai/**',
            '**/ai',
            '**/ui/**',
            '**/ui',
          ],
        },
      ],
    },
  },

  {
    files: ['src/engine/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', ...PURE_DOMAIN_FORBIDDEN_GLOBALS],
      'no-restricted-properties': NO_MATH_RANDOM_RULE,
      'no-restricted-imports': [
        'error',
        {
          paths: ['react', 'react-dom'],
          patterns: [
            'react/*',
            'react-dom/*',
            '**/App',
            '**/App.*',
            '**/main',
            '**/main.*',
            '**/ai/**',
            '**/ai',
            '**/ui/**',
            '**/ui',
          ],
        },
      ],
    },
  },

  {
    files: ['src/ai/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', ...PURE_DOMAIN_FORBIDDEN_GLOBALS],
      'no-restricted-properties': NO_MATH_RANDOM_RULE,
      'no-restricted-imports': [
        'error',
        {
          paths: ['react', 'react-dom'],
          patterns: [
            'react/*',
            'react-dom/*',
            '**/App',
            '**/App.*',
            '**/main',
            '**/main.*',
            '**/ui/**',
            '**/ui',
          ],
        },
      ],
    },
  },
]);
