#!/usr/bin/env node
/**
 * Windows-friendly bridge CLI around rust-blender-mcp.exe.
 *
 * Avoids PowerShell quote mangling and forwards Blender timing lines (stderr)
 * only on error (or with --verbose).
 *
 * Usage:
 *   node scripts/blender-mcp-call.mjs ping
 *   node scripts/blender-mcp-call.mjs --py "import bpy; print(len(bpy.data.objects))"
 *   node scripts/blender-mcp-call.mjs --py-file scripts/blender/my_asset.py
 *   node scripts/blender-mcp-call.mjs --op '{"Look":{"view":"angles"}}' --save tmp/look.png
 *   node scripts/blender-mcp-call.mjs --op-file tmp/op.json --save tmp/view.png
 *   node scripts/blender-mcp-call.mjs --no-launch --py "..."   # require an already-running Blender
 *   node scripts/blender-mcp-call.mjs --exec full --py-file ... # allow os.remove/tempfile/etc.
 *   node scripts/blender-mcp-call.mjs --sync --py-file ...     # sync GLB manifest after success
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function findRustBlenderExe() {
  const candidates = [
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'rust-blender-mcp', 'bin', 'rust-blender-mcp.exe')
      : null,
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, 'AppData', 'Local', 'rust-blender-mcp', 'bin', 'rust-blender-mcp.exe')
      : null,
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'rust-blender-mcp';
}

export function findBlenderExe() {
  if (process.env.BLENDER_PATH && fs.existsSync(process.env.BLENDER_PATH)) return process.env.BLENDER_PATH;
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
  const base = path.join(pf, 'Blender Foundation');
  if (fs.existsSync(base)) {
    const dirs = fs.readdirSync(base).sort().reverse();
    for (const d of dirs) {
      const exe = path.join(base, d, 'blender.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return 'blender';
}

export function cleanCode(src) {
  // Strip UTF-8 BOM (PowerShell 5.1 Set-Content -Encoding UTF8 adds BOM).
  return src.replace(/^\uFEFF/, '').replace(/\uFEFF/g, '');
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) main();

function main() {
const args = process.argv.slice(2);
if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
  console.log('Usage: node scripts/blender-mcp-call.mjs [--no-launch] [--exec off|guarded|full] [--blender <path>] [--pid <pid>] [--save <png>] [--sync] [--verbose] (--py <code> | --py-file <path> | --op <json> | --op-file <path> | ping | doctor)');
  process.exit(args.length === 0 ? 2 : 0);
}

if (args[0] === 'doctor') {
  const exePath = findRustBlenderExe();
  const blenderPath = findBlenderExe();
  console.log(`rust-blender-mcp: ${exePath}`);
  console.log(`blender:          ${blenderPath}`);
  const doc = spawnSync(exePath, ['doctor'], { encoding: 'utf8', windowsHide: true });
  if (doc.stdout) process.stdout.write(doc.stdout);
  if (doc.stderr) process.stderr.write(doc.stderr);
  if (doc.error) {
    console.error(doc.error.message);
    process.exit(1);
  }
  if (!fs.existsSync(blenderPath)) {
    console.error(`[ERROR] blender.exe not found at ${blenderPath} (set BLENDER_PATH)`);
    process.exit(1);
  }
  process.exit(doc.status ?? 1);
}

const extraFlags = [];
let savePath = null;
let doSync = false;
let verbose = false;
let launch = true;
let opJson = null;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--no-launch') {
    launch = false;
  } else if (a === '--exec') {
    extraFlags.push('--exec', args[++i] ?? 'guarded');
  } else if (a === '--blender') {
    extraFlags.push('--blender', args[++i] ?? '');
  } else if (a === '--pid') {
    extraFlags.push('--pid', args[++i] ?? '');
  } else if (a === '--save') {
    savePath = args[++i] ?? null;
  } else if (a === '--sync') {
    doSync = true;
  } else if (a === '--verbose') {
    verbose = true;
  } else if (a === '--py') {
    opJson = JSON.stringify({ Exec: { code: cleanCode(args[++i] ?? '') } });
  } else if (a === '--py-file') {
    const file = args[++i] ?? '';
    opJson = JSON.stringify({ Exec: { code: cleanCode(fs.readFileSync(file, 'utf8')) } });
  } else if (a === '--op') {
    const raw = args[++i] ?? '';
    opJson = JSON.stringify(JSON.parse(raw));
  } else if (a === '--op-file') {
    const file = args[++i] ?? '';
    opJson = JSON.stringify(JSON.parse(cleanCode(fs.readFileSync(file, 'utf8'))));
  } else if (a === 'ping' || a === 'Ping') {
    opJson = JSON.stringify('Ping');
  } else {
    // Positional: accept JSON object/string, or treat as inline Python code.
    const trimmed = a.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('"')) {
      opJson = JSON.stringify(JSON.parse(trimmed));
    } else {
      opJson = JSON.stringify({ Exec: { code: cleanCode(a) } });
    }
  }
}

if (!opJson) {
  console.error('No operation provided.');
  process.exit(2);
}

if (savePath) {
  const dir = path.dirname(path.resolve(savePath));
  fs.mkdirSync(dir, { recursive: true });
}

const exe = findRustBlenderExe();
const blender = findBlenderExe();
const cliArgs = ['call'];
if (launch) cliArgs.push('--launch');
if (!extraFlags.includes('--blender')) cliArgs.push('--blender', blender);
cliArgs.push(...extraFlags);
if (savePath) cliArgs.push('--save', path.resolve(savePath));
cliArgs.push(opJson);

const res = spawnSync(exe, cliArgs, {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  windowsHide: false,
});

if (res.error) {
  console.error('Failed to execute rust-blender-mcp:', res.error.message);
  process.exit(1);
}

if (res.stdout) process.stdout.write(res.stdout);
if (res.stderr && (res.status !== 0 || verbose)) process.stderr.write(res.stderr);

if (res.status === 0 && doSync) {
  const sync = spawnSync(process.execPath, [path.join('scripts', 'sync-asset-manifest.mjs')], {
    encoding: 'utf8',
  });
  if (sync.stdout) process.stdout.write(sync.stdout);
  if (sync.stderr) process.stderr.write(sync.stderr);
  if (sync.status !== 0) process.exit(sync.status ?? 1);
}

process.exit(res.status ?? 1);
}
