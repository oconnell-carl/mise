import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import { miseGuardrailsPlugin } from './eslint-rules/mise-guardrails.mjs';

const LEGACY_COMPLEXITY_CEILINGS = {
  'src/shared/planner.ts': 73,
  'src/server/app.ts': 72,
  'src/server/storeFetcher.ts': 66,
  'src/client/App.tsx': 59,
  'src/client/components/WeeklyQuizFlow.tsx': 57,
  'src/client/components/OnboardingFlow.tsx': 53,
  'src/server/youtubeImporter.ts': 51,
  'src/client/components/RecipeDetail.tsx': 45,
  'src/client/cfePng.ts': 41,
  'src/shared/cfe.ts': 37,
  'src/client/components/ProfileTab.tsx': 33,
  'src/client/components/CfeTableView.tsx': 32,
  'src/shared/ingredientResolution.ts': 30,
  'src/shared/units.ts': 30,
  'src/shared/export.ts': 28,
  'src/client/components/ResolveIngredientSheet.tsx': 27,
  'src/shared/weeklyQuiz.ts': 27,
  'src/shared/calculations.ts': 26,
  'src/client/components/RecipesView.tsx': 24,
  'src/client/components/GroceryListView.tsx': 22,
  'src/client/components/KitchenTimerPill.tsx': 21,
  'src/client/recipeDisplay.ts': 21,
  'src/shared/youtube.ts': 21,
};

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'data/**',
      'holdout/**',
      'test-results/**',
      'playwright-report/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}', 'scripts/**/*.{ts,tsx}', 'e2e/**/*.ts', 'playwright.config.ts'],
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      mise: miseGuardrailsPlugin,
    },
    rules: {
      'mise/no-comments': 'error',
      'mise/no-cross-layer-imports': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': true,
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': true,
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      complexity: ['error', { max: 20 }],
    },
  },
  ...Object.entries(LEGACY_COMPLEXITY_CEILINGS).map(([file, max]) => ({
    files: [file],
    rules: {
      complexity: ['error', { max }],
    },
  })),
  {
    files: ['src/client/**/*.{ts,tsx}'],
    ignores: ['src/client/hooks/**/*.{ts,tsx}'],
    rules: {
      'mise/no-product-use-effect': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/client/hooks/**/*.{ts,tsx}', 'src/client/download.ts'],
    rules: {
      'mise/no-raw-timers': 'error',
    },
  },
);
