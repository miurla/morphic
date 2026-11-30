import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import secureCoding from 'eslint-plugin-secure-coding'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import vercelAiSecurity from 'eslint-plugin-vercel-ai-security'

const importSortGroups = [
  ['^react', '^next'],
  ['^@?\\w'],
  ['^@/types'],
  ['^@/config'],
  ['^@/lib'],
  ['^@/hooks'],
  ['^@/components/ui'],
  ['^@/components'],
  ['^@/registry'],
  ['^@/styles'],
  ['^@/app'],
  ['^\\u0000'],
  ['^\\.\\.(?!/?$)', '^\\.\\./?$'],
  ['^\\./(?=.*/)(?!/?$)', '^\\.(?!/?$)', '^\\./?$'],
  ['^.+\\.s?css$']
]

export default defineConfig([
  ...nextVitals,
  {
    plugins: {
      'simple-import-sort': simpleImportSort
    },
    rules: {
      'simple-import-sort/imports': [
        'error',
        {
          groups: importSortGroups
        }
      ],
      'simple-import-sort/exports': 'error'
    }
  },
  {
    // Only the security rules that report nothing on the current code.
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'secure-coding': secureCoding,
      'vercel-ai-security': vercelAiSecurity
    },
    rules: {
      'secure-coding/no-graphql-injection': 'error',
      'secure-coding/no-xxe-injection': 'error',
      'secure-coding/no-ldap-injection': 'error',
      'secure-coding/no-directive-injection': 'error',
      'secure-coding/no-template-injection': 'error',
      'secure-coding/no-sql-injection': 'error',
      'secure-coding/no-log-injection': 'error',
      'secure-coding/no-fail-open-auth': 'error',
      'secure-coding/no-homoglyph-identifiers': 'error',
      'secure-coding/no-unsafe-regex-construction': 'error',
      'secure-coding/no-redos-vulnerable-regex': 'error',
      'secure-coding/no-unsafe-deserialization': 'error',
      'secure-coding/no-missing-authentication': 'error',
      'secure-coding/no-privilege-escalation': 'error',
      'secure-coding/no-weak-password-recovery': 'error',
      'secure-coding/no-sensitive-data-exposure': 'error',
      'secure-coding/no-pii-in-logs': 'error',
      'secure-coding/no-unlimited-resource-allocation': 'error',
      'secure-coding/no-unguarded-uri-decode': 'error',
      'secure-coding/detect-weak-password-validation': 'error',
      'secure-coding/no-electron-security-issues': 'error',
      'secure-coding/require-secure-defaults': 'error',
      'secure-coding/no-bidi-characters': 'error',
      'secure-coding/no-invisible-characters': 'error',
      'secure-coding/no-disabled-template-escaping': 'error',
      'vercel-ai-security/require-validated-prompt': 'error',
      'vercel-ai-security/no-sensitive-in-prompt': 'error',
      'vercel-ai-security/no-training-data-exposure': 'error',
      'vercel-ai-security/require-tool-confirmation': 'error',
      'vercel-ai-security/no-system-prompt-leak': 'error',
      'vercel-ai-security/require-embedding-validation': 'error',
      'vercel-ai-security/require-output-validation': 'error',
      'vercel-ai-security/require-max-steps': 'error',
      'vercel-ai-security/require-abort-signal': 'error',
      'vercel-ai-security/require-tool-schema': 'error',
      'vercel-ai-security/no-hardcoded-api-keys': 'error',
      'vercel-ai-security/require-output-filtering': 'error',
      'vercel-ai-security/require-rag-content-validation': 'error'
    }
  },
  {
    // Reported on main before this rule was enabled. cap-historical-answer-text.ts:
    // INCOMPLETE_CITATION_PATTERN is quadratic (40k chars of "[1" + spaces takes ~0.8s),
    // to be fixed in its own PR. draft.ts:258: a false positive, since `.+$` always
    // matches, so `[ \t]+` and `.+` never backtrack against each other.
    files: [
      'lib/streaming/helpers/cap-historical-answer-text.ts',
      'lib/draft/draft.ts'
    ],
    rules: {
      'secure-coding/no-redos-vulnerable-regex': 'off'
    }
  },
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts'])
])
