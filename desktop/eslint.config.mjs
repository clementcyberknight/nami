// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/** Import boundaries per process (AGENTS.md §8.B). */
const nodeBuiltins = ['fs', 'path', 'child_process', 'os', 'crypto', 'url', 'worker_threads'].flatMap((m) => [m, `node:${m}`]);
const dataAndAi = ['better-sqlite3', '@relate/relate', 'ai'];

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'dist/**',
      'release/**',
      'node_modules/**',
      'eslint.config.mjs',
      'src/renderer/public/**',
      'src/renderer/src/components/**',
      'src/renderer/src/utils/**',
      'src/renderer/src/hooks/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': true, 'ts-ignore': true, 'ts-nocheck': true }],
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-restricted-exports': ['error', { restrictDefaultExports: { direct: true } }],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat.recommended,
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      'no-restricted-imports': ['error', { paths: ['electron', ...nodeBuiltins, ...dataAndAi] }],
    },
  },
  {
    files: ['src/preload/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [...nodeBuiltins, ...dataAndAi], patterns: ['**/main/**', '**/core/**'] }],
    },
  },
  {
    files: ['src/main/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: dataAndAi, patterns: ['**/core/**', '**/renderer/**'] }],
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['electron', 'react', 'react-dom'],
          patterns: ['**/main/**', '**/renderer/**', '**/preload/**'],
        },
      ],
    },
  },
  {
    // Config files are required to default-export.
    files: ['*.config.{ts,mts}'],
    rules: { 'no-restricted-exports': 'off' },
  },
);
