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

if (!iscc) {
  console.error('Inno Setup not found. Install from https://jrsoftware.org/isdl.php');
  console.log('After installing, run: "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe" installer/installer.iss');
  process.exit(1);
}

execFileSync(iscc, [issPath], { stdio: 'inherit' });
console.log('Done! Installer at dist/RestroBombPrintAgent-Setup.exe');
