import { react } from '@digitalcanopy/eslint-config/react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactPlugin from 'eslint-plugin-react';
import globals from 'globals';

// Staged burndown measured 2026-12-27 during the ecosystem lint rollout.
// Plugins re-registered in-object: flat config requires the plugin in
// the same object that references its rules. After eslint-config 0.2.0
// publishes, this whole block collapses to `import { staged }`.
const stagedBurndown = {
  plugins: { 'react-hooks': reactHooks, react: reactPlugin },
  rules: {
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-unused-vars': [
      'warn',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
    ],
    'no-empty': 'warn',
    'react-hooks/exhaustive-deps': 'warn',
    'no-useless-assignment': 'warn',
    'react/no-unescaped-entities': 'warn',
  },
};

export default [
  ...react,
  {
    // Browser app code: window/document/fetch and friends are runtime
    // globals, not undefined references.
    files: ['src/**/*.{ts,tsx,js,jsx}', 'tests/**/*.{ts,tsx,js,jsx}', 'vite.config.*'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // Node-side scripts and config: process/Buffer/console.
    files: ['scripts/**/*.{js,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },
  stagedBurndown,
  { ignores: ['dist/**', 'coverage/**', 'public/**'] },
];
