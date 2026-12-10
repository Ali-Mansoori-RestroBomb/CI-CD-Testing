import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import { createEslintConfig } from "./eslint.config.shared.mjs";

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

export default createEslintConfig({
  js,
  defineConfig,
  globalIgnores,
  react,
  reactHooks,
  globals,
  tseslint,
  jsFiles,
  testFiles: [
    "**/*.{test,spec}.{js,jsx,mjs,cjs}",
    "**/__tests__/**/*.{js,jsx,mjs,cjs}",
  ],
  tsFiles,
  additionalConfigs: [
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
  ],
});