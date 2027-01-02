import fs from 'node:fs';
import path from 'node:path';

const requiredDataFiles = [
  'data/characters/player.json',
  'data/monsters/monsters.json',
  'data/skills/skills.json',
  'data/items/items.json',
  'data/quests/quests.json',
  'data/maps/thanh_van_son.json',
  'data/tower/floors.json',
  'data/progression/realms.json',
  'data/cultivation/manuals.json',
];

let failed = false;
for (const rel of requiredDataFiles) {
  const full = path.resolve(rel);
  if (!fs.existsSync(full)) {
    console.error(`[MISSING] ${rel}`);
    failed = true;
    continue;
  }
  try {
    JSON.parse(fs.readFileSync(full, 'utf-8'));
    console.log(`[OK] ${rel}`);
  } catch (err) {
    console.error(`[INVALID JSON] ${rel}:`, err);
    failed = true;
  }
}

// Verify every dedicated iconAsset exists under public/
let iconCount = 0;
for (const dataPath of ['data/items/items.json', 'data/cultivation/manuals.json']) {
  const entries = JSON.parse(fs.readFileSync(path.resolve(dataPath), 'utf-8'));
  for (const entry of entries) {
    if (!entry.iconAsset) continue;
    const relPublic = entry.iconAsset.replace(/^\.\//, 'public/');
    if (!fs.existsSync(path.resolve(relPublic))) {
      console.error(`[MISSING ICON] ${entry.id} -> ${relPublic}`);
      failed = true;
    } else {
      iconCount++;
    }
  }
}

// Verify generated GLB manifest entries exist under public/ and have valid GLB v2 headers
const generatedManifestPath = path.resolve('src/assets/generatedAssets.json');
if (fs.existsSync(generatedManifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(generatedManifestPath, 'utf-8'));
  let glbCount = 0;
  for (const [category, entries] of Object.entries(manifest)) {
    if (!entries || typeof entries !== 'object') continue;
    for (const [key, urlPath] of Object.entries(entries)) {
      if (!urlPath) continue;
      if (/^(https?:)?\/\//i.test(urlPath) || urlPath.startsWith('data:')) continue;
      const cleanRel = String(urlPath).replace(/^\.\//, '').replace(/^\//, '');
      const full = path.resolve('public', cleanRel);
      if (!fs.existsSync(full)) {
        console.error(`[MISSING GLB] ${category}:${key} -> ${full}`);
        failed = true;
        continue;
      }
      const fd = fs.openSync(full, 'r');
      const header = Buffer.alloc(12);
      const read = fs.readSync(fd, header, 0, 12, 0);
      fs.closeSync(fd);
      if (read < 12 || header.toString('ascii', 0, 4) !== 'glTF' || header.readUInt32LE(4) !== 2) {
        console.error(`[INVALID GLB] ${category}:${key} (bad magic or non-v2 header): ${full}`);
        failed = true;
        continue;
      }
      glbCount++;
    }
  }
  console.log(`[OK] generatedAssets.json (${glbCount} GLB file(s) verified)`);
}

if (failed) process.exit(1);
console.log(`Asset/Data validation passed (${iconCount} dedicated SVG icons verified).`);
