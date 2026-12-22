// Commercial Windows Build Script (run locally on Windows or GitHub Actions)
// Usage: npm run build:windows
// Produces release-windows/ with minified frontend (dist/), bundled server,
// and first-run setup launcher — ZERO TypeScript or Kotlin source code included.

import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'release-windows');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

console.log('1/3 Building commercial frontend (APK source tab hidden)...');
execSync('npx vite build', {
  stdio: 'inherit',
  env: { ...process.env, VITE_COMMERCIAL_MODE: 'true' },
});
fs.cpSync(path.join(root, 'dist'), path.join(outDir, 'dist'), { recursive: true });

console.log('2/3 Bundling & minifying backend server...');
const esbuildBin = path.join(root, 'node_modules', 'esbuild', 'bin', 'esbuild');
execFileSync(
  process.execPath,
  [
    esbuildBin,
    'server.ts',
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--minify',
    '--outfile=release-windows/dialbridge-server.cjs',
    '--external:pg-native',
    '--external:vite',
    '--external:esbuild',
    '--external:lightningcss',
    '--external:@vitejs/devtools/config',
    '--define:import.meta.url=__dbImportMetaUrl',
    '--define:process.env.NODE_ENV="production"',
    '--define:process.env.COMMERCIAL_MODE="true"',
    "--banner:js=const __dbImportMetaUrl = require('node:url').pathToFileURL(__filename).href;",
  ],
  { stdio: 'inherit' }
);

console.log('3/3 Copying first-run setup launcher & PostgreSQL schema...');
const setupBat = path.join(root, 'scripts', 'DialBridge-FirstRun.bat');
if (fs.existsSync(setupBat)) {
  fs.copyFileSync(setupBat, path.join(outDir, 'Start-DialBridge.bat'));
}
const schemaSql = path.join(root, 'src', 'db', 'schema.sql');
if (fs.existsSync(schemaSql)) {
  fs.copyFileSync(schemaSql, path.join(outDir, 'dialbridge-schema.sql'));
}

console.log('\nReady! To wrap into a standalone DialBridge.exe on Windows, run:');
console.log('  npx @yao-pkg/pkg release-windows/dialbridge-server.cjs --targets node20-win-x64 --output release-windows/DialBridge.exe');
console.log('\nInclude dist/, DialBridge.exe, Start-DialBridge.bat, and your signed DialBridge-Agent.apk in the ZIP you upload under Admin -> Releases.');
