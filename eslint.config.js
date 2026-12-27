import hooks from 'eslint-plugin-react-hooks';
import ts from 'typescript-eslint';
export default ts.config(
  { ignores: ['demo/shop/**', '**/dist/**', '**/node_modules/**', '**/.wrangler/**', '**/test-results/**', '**/playwright-report/**', 'ml/.venv/**'] },
  ...ts.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }], '@typescript-eslint/no-unused-expressions': ['error', { allowTernary: true, allowShortCircuit: true }] } },
  { files: ['apps/web/**/*.{ts,tsx}', 'packages/ui/**/*.tsx'], plugins: { 'react-hooks': hooks }, rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' } },
  { files: ['**/test/**', 'tests/**'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
  // The deployable Worker must never reach development fixtures.
  { files: ['apps/api/src/**/*.ts'], rules: { 'no-restricted-imports': ['error', { patterns: ['**/dev/*', '**/test/*'] }], 'no-console': ['error', { allow: ['error'] }] } },
);
