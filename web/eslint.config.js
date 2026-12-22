// ESLint flat config for the web app (TypeScript + React).
// The lint toolchain lives in ./lint with its own TypeScript 6: typescript-eslint needs the
// TypeScript 6 JS API, and the app itself builds with TypeScript 7. `npm run lint` installs it
// on first use.
import { createRequire } from 'node:module';

const require = createRequire(new URL('./lint/package.json', import.meta.url));
const js = require('@eslint/js');
const tseslint = require('typescript-eslint');
const reactHooks = require('eslint-plugin-react-hooks');
const globals = require('globals');

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'lint/**', 'public/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
