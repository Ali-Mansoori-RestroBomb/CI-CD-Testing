import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

console.log('Step 1: Building exe with pkg...');
execFileSync('npm', ['run', 'build:exe'], { cwd: root, stdio: 'inherit' });

console.log('Step 2: Building installer with Inno Setup...');
const issPath = path.join(__dirname, 'installer.iss');

const innoPaths = [
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
];

let iscc = null;
for (const p of innoPaths) {
  if (fs.existsSync(p)) { iscc = p; break; }
}

// One source of truth for the version. The .iss used to hardcode it and drifted
// from package.json, so the installer announced a version the exe inside it was
// not — and Add/Remove Programs then lied about which build a shop was running.
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));

if (!iscc) {
  console.error('Inno Setup not found. Install from https://jrsoftware.org/isdl.php');
  console.log(`After installing, run: "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe" /DMyAppVersion=${version} installer/installer.iss`);
  process.exit(1);
}

console.log(`Building installer for v${version}...`);
execFileSync(iscc, [`/DMyAppVersion=${version}`, issPath], { stdio: 'inherit' });
console.log('Done! Installer at dist/RestroBombPrintAgent-Setup.exe');
