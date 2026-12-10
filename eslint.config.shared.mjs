export function createEslintConfig({
  js,
  defineConfig,
  globalIgnores,
  react,
  reactHooks,
  globals,
  tseslint,
  jsFiles,
  testFiles,
  tsFiles,
  additionalConfigs = [],
}) {
  return defineConfig([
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
      files: testFiles,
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
    ...additionalConfigs,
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
}
