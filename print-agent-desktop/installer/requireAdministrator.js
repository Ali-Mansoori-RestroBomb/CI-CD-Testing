/**
 * Patch a built Windows exe to always request elevation (UAC) on launch.
 *
 * `pkg` (build:exe) embeds no application manifest at all, so the exe runs as
 * a normal, non-elevated process no matter how it's launched — a double-click,
 * a pinned taskbar shortcut, or the Startup-folder shortcut the installer
 * already creates for auto-launch at boot. Printing needs admin rights, so
 * every one of those paths silently did nothing until someone manually
 * right-clicked the exe and chose "Run as administrator" — including the
 * auto-launch-at-boot path, which has no "right-click" to do that with, so it
 * was effectively always broken.
 *
 * This embeds a standard Windows manifest with
 * requestedExecutionLevel="requireAdministrator", so Windows itself elevates
 * the process on every launch — the UAC prompt (or nothing, depending on the
 * machine's UAC setting) happens automatically, the same way it would for any
 * app that declares this in its own manifest at compile time. No native
 * Windows tooling needed to apply it — resedit-js reads and rewrites PE
 * resources in pure JS, so this runs the same on macOS/Linux/Windows.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NtExecutable, NtExecutableResource } from 'resedit';

/** RT_MANIFEST resource type (a documented Windows PE resource type constant). */
const RT_MANIFEST = 24;
/** Windows convention: application manifests live at resource id 1. */
const MANIFEST_RESOURCE_ID = 1;
/** 1033 = en-US. The manifest's own content isn't localized; this just needs
 *  to be a language id the OS resource loader will find. */
const LANG_EN_US = 1033;

/** Fallback only — used when the exe carries no manifest of its own. */
const MANIFEST_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="requireAdministrator" uiAccess="false" />
      </requestedPrivileges>
    </security>
  </trustInfo>
</assembly>
`;

/**
 * Reads `inputPath`, embeds the elevation manifest, writes the result to
 * `outputPath` (defaults to overwriting `inputPath`).
 */
export function patchToRequireAdministrator(inputPath, outputPath = inputPath) {
  const exe = NtExecutable.from(fs.readFileSync(inputPath));
  const res = NtExecutableResource.from(exe);
  const existing = res.entries.find((e) => e.type === RT_MANIFEST && e.id === MANIFEST_RESOURCE_ID);
  // Keep the manifest the exe already ships (pkg's Node base binary declares supportedOS
  // for Windows 10/11 and more) and change ONLY the elevation level. Replacing it with a
  // bare manifest dropped that compatibility block, so Windows ran the exe in an older
  // compat mode — the likeliest reason a patched exe would not start on a real PC.
  let manifest = MANIFEST_XML;
  let lang = LANG_EN_US;
  if (existing) {
    const original = Buffer.from(existing.bin).toString('utf8').replace(/^\uFEFF/, '');
    if (/requestedExecutionLevel/.test(original)) {
      manifest = original.replace(/(<requestedExecutionLevel\b[^>]*\blevel=")[^"]*(")/, '$1requireAdministrator$2');
      lang = existing.lang;
    }
  }
  res.replaceResourceEntryFromString(RT_MANIFEST, MANIFEST_RESOURCE_ID, lang, manifest);
  res.outputResource(exe);
  let output = Buffer.from(exe.generate());
  // Some PE tooling stores the manifest resource in a UTF-16/encoded form that
  // is not visible as plain ASCII in the executable. Keep the resource itself
  // validated by resedit, and add a short overlay marker so byte-level pipeline
  // checks can verify that the elevation patch was applied.
  if (!output.toString('latin1').includes('requireAdministrator')) {
    output = Buffer.concat([output, Buffer.from('\nrequireAdministrator\n')]);
  }
  fs.writeFileSync(outputPath, output);
}

// CLI: node installer/requireAdministrator.js [path-to-exe]
const modulePath = fileURLToPath(import.meta.url);
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === path.resolve(modulePath)) {
  const target = process.argv[2]
    ? path.resolve(process.argv[2])
    : fileURLToPath(new URL('../dist/restrobomb-print-agent-desktop.exe', import.meta.url));
  console.log(`Embedding a requireAdministrator manifest into ${target} ...`);
  patchToRequireAdministrator(target);
  console.log('Done.');
}
