import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import { createEslintConfig } from "../../eslint.config.shared.mjs";

export default createEslintConfig({
  js,
  defineConfig,
  globalIgnores,
  react,
  reactHooks,
  globals,
  tseslint,
  jsFiles: ["**/*.{js,jsx,mjs,cjs}"],
  testFiles: [
    "**/*.{test,spec}.{js,jsx,mjs,cjs}",
    "**/__tests__/**/*.{js,jsx,mjs,cjs}",
  ],
  tsFiles: ["**/*.{ts,tsx}"],
});
