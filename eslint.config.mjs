import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const jsFiles = [
  "client/**/*.{js,jsx,mjs,cjs}",
  "cms-app/**/*.{js,jsx,mjs,cjs}",
  "connect-extension/**/*.{js,jsx,mjs,cjs}",
  "customer-pwa/**/*.{js,jsx,mjs,cjs}",
  "finder-pwa/**/*.{js,jsx,mjs,cjs}",
  "fleet-pwa/**/*.{js,jsx,mjs,cjs}",
  "print-agent-desktop/**/*.{js,jsx,mjs,cjs}",
  "restrofinder-web/**/*.{js,jsx,mjs,cjs}",
  "server/**/*.{js,jsx,mjs,cjs}",
  "website/**/*.{js,jsx,mjs,cjs}",
  "tools/**/*.{js,jsx,mjs,cjs}",
];

const tsFiles = [
  "client/**/*.{ts,tsx}",
  "cms-app/**/*.{ts,tsx}",
  "connect-extension/**/*.{ts,tsx}",
  "customer-pwa/**/*.{ts,tsx}",
  "finder-pwa/**/*.{ts,tsx}",
  "fleet-pwa/**/*.{ts,tsx}",
  "print-agent-desktop/**/*.{ts,tsx}",
  "restrofinder-web/**/*.{ts,tsx}",
  "server/**/*.{ts,tsx}",
  "website/**/*.{ts,tsx}",
];

export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "**/.next/**",
    "**/dist/**",
    "**/build/**",
    "**/coverage/**",
    "**/out/**",
  ]),
  {
    files: jsFiles,
    extends: [js.configs.recommended],
    plugins: {
      react,
      "react-hooks": reactHooks,
    },
    rules: {
      "no-control-regex": "off",
      "no-misleading-character-class": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-unused-vars": "off",
      "react/jsx-uses-vars": "error",
    },
    languageOptions: {
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: [
      "**/*.{test,spec}.{js,jsx,mjs,cjs}",
      "**/__tests__/**/*.{js,jsx,mjs,cjs}",
    ],
    languageOptions: {
      globals: {
        afterAll: "readonly",
        afterEach: "readonly",
        beforeAll: "readonly",
        beforeEach: "readonly",
        describe: "readonly",
        expect: "readonly",
        it: "readonly",
        jest: "readonly",
        test: "readonly",
        vi: "readonly",
      },
    },
  },
  {
    files: ["connect-extension/**/*.{js,jsx,mjs,cjs,ts,tsx}"],
    languageOptions: {
      globals: {
        chrome: "readonly",
      },
    },
  },
  {
    files: ["website/scripts/capture/*.js"],
    languageOptions: {
      globals: {
        db: "readonly",
        print: "readonly",
        quit: "readonly",
      },
    },
  },
  {
    files: tsFiles,
    extends: [...tseslint.configs.recommended],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
]);