/**
 * Backend lint rules. The `lint` script had no configuration at all, so it could not run (and CI did not lint).
 * Correctness rules are errors; style/strictness rules that the existing codebase violates widely are warnings,
 * so CI blocks real mistakes without forcing a repo-wide rewrite. Tighten these over time.
 */
module.exports = {
  parser: '@typescript-eslint/parser',
  parserOptions: { sourceType: 'module', ecmaVersion: 2022 },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  root: true,
  env: { node: true, jest: true, es2022: true },
  ignorePatterns: ['.eslintrc.js', 'dist/', 'node_modules/', 'prisma/migrations/', '*.js'],
  rules: {
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    '@typescript-eslint/no-empty-function': 'off',
    '@typescript-eslint/ban-types': 'warn',
    '@typescript-eslint/ban-ts-comment': 'warn',
    'no-empty': ['warn', { allowEmptyCatch: true }],
    'no-useless-escape': 'warn',
    'no-case-declarations': 'warn',
    'prefer-const': 'warn',
    // Lazy optional requires (cloudinary) are deliberate.
    '@typescript-eslint/no-var-requires': 'warn',
    // curriculum/html-parser matches Coptic letters with combining marks on purpose.
    'no-misleading-character-class': 'warn',
  },
}
