import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const configFile = fileURLToPath(new URL("../eslint.config.mjs", import.meta.url));
const repos = [
  "client",
  "cms-app",
  "connect-extension",
  "customer-pwa",
  "finder-pwa",
  "fleet-pwa",
  "print-agent-desktop",
  "restrofinder-web",
  "server",
  "website",
  "tools",
];
const extensions = "{js,jsx,mjs,cjs,ts,tsx}";

const eslint = new ESLint({
  cwd: repoRoot,
  overrideConfigFile: configFile,
});
const results = await eslint.lintFiles(
  repos.map((repo) => `${repo}/**/*.${extensions}`),
);
const formatter = await eslint.loadFormatter("stylish");
const output = formatter.format(results);

if (output) {
  process.stdout.write(output);
}

if (results.some(({ errorCount, warningCount, fatalErrorCount }) =>
  errorCount > 0 || warningCount > 0 || fatalErrorCount > 0
)) {
  process.exitCode = 1;
} else {
  console.log("JavaScript and TypeScript lint passed.");
}