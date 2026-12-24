import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      '.orca/',
      '.preview/',
      '.store-images/',
      'frontends/orca/ui/fonts/',
      '.claude/worktrees/',
      'docs/',
      'example/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // A best-effort call may fail without a handler: `catch {}` says so.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // `_name` marks a value taken out of an object so the rest can be kept.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { varsIgnorePattern: '^_', argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['frontends/orca/src/**/*.ts', 'frontends/orca/scripts/**/*.{ts,mjs}', 'tests/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['frontends/orca/ui/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Tests stand in for the host and the worker with loosely typed doubles.
    files: ['**/*.test.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  prettier,
)
