import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier/flat';

const floatMessage =
  'Never convert money to a JS number. Use src/lib/money and keep amounts as Decimal or string.';

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  prettier,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Instead of the compiler options, which also reject the code Next.js generates.
      '@typescript-eslint/no-unused-vars': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // decimal.js is wrapped once, so precision and validation cannot differ between callers.
    files: ['**/*.{ts,tsx}'],
    ignores: ['src/lib/money/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'decimal.js', message: 'Import from @/lib/money instead.' }] },
      ],
    },
  },
  {
    files: ['src/lib/money/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'Number', message: floatMessage },
        { name: 'parseFloat', message: floatMessage },
        { name: 'parseInt', message: floatMessage },
      ],
      'no-restricted-properties': [
        'error',
        { property: 'toNumber', message: floatMessage },
        { object: 'Math', property: 'round', message: floatMessage },
        { object: 'Math', property: 'floor', message: floatMessage },
        { object: 'Math', property: 'ceil', message: floatMessage },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "UnaryExpression[operator='+']", message: floatMessage },
      ],
    },
  },
  globalIgnores([
    '.next/**',
    '.cache/**',
    'out/**',
    'build/**',
    'coverage/**',
    'test-results/**',
    'playwright-report/**',
    'next-env.d.ts',
  ]),
]);
