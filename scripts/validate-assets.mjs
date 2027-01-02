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

if (failed) process.exit(1);
console.log(`Asset/Data validation passed (${iconCount} dedicated SVG icons verified).`);
