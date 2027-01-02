#!/usr/bin/env node
/**
 * Auto-discovers exported .glb files under public/assets/models and writes
 * src/assets/generatedAssets.json (consumed by src/assets/assetManifest.ts).
 *
 * Folder conventions under public/assets/models:
 *   player/          -> player          (player.glb or base.glb -> key "base")
 *   outfits/         -> outfits         (key = filename stem, e.g. weapon_t3, armor_t1, helmet_t2)
 *   accessories/     -> accessories     (key = filename stem, e.g. necklace_t1, ring_t2)
 *   monsters/        -> monsters        (key = monster ID, e.g. hac_lang.glb -> hac_lang)
 *   mounts/          -> mounts          (key = mount item ID, e.g. mount_t1.glb -> mount_t1)
 *   spirit-beasts/   -> spiritBeasts    (also accepts spiritBeasts/ or beasts/)
 *   artifacts/       -> artifacts       (key = item ID, e.g. artifact_t1.glb)
 *   props/           -> props           (key: npc, tree_pine, tree_peach, rock, pavilion, portal_gate, lantern)
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MODELS_DIR = path.join(ROOT, 'public', 'assets', 'models');
const OUT_FILE = path.join(ROOT, 'src', 'assets', 'generatedAssets.json');

const DIR_TO_CATEGORY = {
  player: 'player',
  outfits: 'outfits',
  accessories: 'accessories',
  monsters: 'monsters',
  mounts: 'mounts',
  'spirit-beasts': 'spiritBeasts',
  spiritbeasts: 'spiritBeasts',
  'spiritBeasts': 'spiritBeasts',
  beasts: 'spiritBeasts',
  artifacts: 'artifacts',
  props: 'props',
  environment: 'props',
};

const CATEGORIES = [
  'player',
  'outfits',
  'accessories',
  'monsters',
  'mounts',
  'spiritBeasts',
  'artifacts',
  'props',
];

const result = Object.fromEntries(CATEGORIES.map((c) => [c, {}]));

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.glb')) out.push(full);
  }
  return out.sort();
}

function toPublicPath(full) {
  const rel = path.relative(path.join(ROOT, 'public'), full).split(path.sep).join('/');
  return `./${rel}`;
}

const files = walk(MODELS_DIR);
let count = 0;
const errors = [];

for (const file of files) {
  // Validate GLB container header (magic 'glTF', version 2).
  const fd = fs.openSync(file, 'r');
  const header = Buffer.alloc(12);
  const bytesRead = fs.readSync(fd, header, 0, 12, 0);
  fs.closeSync(fd);
  if (bytesRead < 12 || header.toString('ascii', 0, 4) !== 'glTF' || header.readUInt32LE(4) !== 2) {
    errors.push(`Invalid GLB (bad magic/version): ${file}`);
    continue;
  }

  const relFromModels = path.relative(MODELS_DIR, file).split(path.sep);
  const stem = path.basename(file, path.extname(file));
  const topFolder = relFromModels.length > 1 ? relFromModels[0] : '';
  const category = DIR_TO_CATEGORY[topFolder] ?? DIR_TO_CATEGORY[topFolder.toLowerCase()] ?? null;

  if (!category) {
    console.warn(`[skip] Unknown folder for "${relFromModels.join('/')}" - place files in one of the known subfolders.`);
    continue;
  }

  const key = category === 'player' && (stem === 'player' || stem === 'base') ? 'base' : stem;
  result[category][key] = toPublicPath(file);
  count += 1;
  console.log(`[mapped] ${category}:${key} -> ${toPublicPath(file)}`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`[ERROR] ${e}`);
  process.exit(1);
}

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(`\nSynced ${count} GLB asset(s) into ${path.relative(ROOT, OUT_FILE)}.`);
