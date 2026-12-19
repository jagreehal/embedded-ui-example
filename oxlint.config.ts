import preset from 'auto-anti-slop';
import { defineConfig } from 'oxlint';

export default defineConfig({
  ...preset,
  plugins: [...preset.plugins, 'react', 'jsx-a11y'],
  ignorePatterns: [...preset.ignorePatterns, 'dist/**'],
  rules: { ...preset.rules, 'react/rules-of-hooks': 'error', 'react/exhaustive-deps': 'error' },
});
