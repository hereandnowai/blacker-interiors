// Root ESLint flat config. Package-level configs extend this.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import globals from "globals";

const bannedAiModules = [
  "ai",
  "@ai-sdk/*",
  "@google/genai",
  "@google/generative-ai",
  "groq-sdk",
  "openai",
  "@anthropic-ai/*",
  "llamaindex",
  "@genkit-ai/*",
  "langchain",
  "@langchain/*", // Rule 4: AI only in apps/ai-worker (Python, LangChain)
];

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/node_modules/**",
      "**/coverage/**",
      "**/generated/**",
      "tooling/fixtures/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { ...globals.node, ...globals.es2023 },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": ["error"], // CLAUDE.md: no `any` without a justifying comment (use eslint-disable-next-line with reason)
      "@typescript-eslint/consistent-type-imports": ["off"], // NestJS DI needs value imports for provider tokens
      "@typescript-eslint/no-extraneous-class": ["error", { allowWithDecorator: true }], // Nest modules are decorated empty classes
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@prisma/client",
              message: "ADR-0001: import the tenant-scoped client from @designos/db instead.",
            },
            ...bannedAiModules
              .filter((m) => !m.endsWith("*"))
              .map((name) => ({
                name,
                message:
                  "Rule 1/4: no AI SDKs or frameworks in TypeScript; AI lives in apps/ai-worker via LangChain.",
              })),
          ],
          patterns: bannedAiModules
            .filter((m) => m.endsWith("*"))
            .map((group) => ({
              group: [group],
              message: "Rule 1/4: no AI SDKs or frameworks in TypeScript.",
            })),
        },
      ],
    },
  },
  { files: ["packages/db/**"], rules: { "no-restricted-imports": "off" } },
  {
    // Test code reads untyped rows from `pg` and fixtures; production code stays fully strict.
    files: ["**/test/**", "**/test-int/**"],
    rules: {
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-call": "off",
    },
  },
  { files: ["**/*.{js,mjs,cjs}"], ...tseslint.configs.disableTypeChecked },
  prettier,
);
