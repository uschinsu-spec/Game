import generatedAssetsJson from './generatedAssets.json';

/**
 * Central manifest for replaceable 3D assets.
 *
 * Zero-edit workflow (recommended):
 * - Export GLBs from Blender into the matching folder under `public/assets/models/`:
 *     player/player.glb            -> player:base
 *     monsters/<monsterId>.glb     -> monsters:<monsterId>
 *     mounts/mount_tN.glb          -> mounts:mount_tN
 *     spirit-beasts/beast_tN.glb   -> spiritBeasts:beast_tN
 *     outfits/weapon_tN.glb etc.   -> outfits:weapon_tN
 *     accessories/necklace_tN.glb  -> accessories:necklace_tN
 *     artifacts/artifact_tN.glb    -> artifacts:artifact_tN
 *     props/npc.glb, props/pavilion.glb, props/tree_pine.glb, ...
 * - Run `npm run assets:sync` (or let the agent run it after generating assets).
 * - Missing entries automatically fall back to built-in procedural models.
 *
 * Manual overrides in MANUAL_OVERRIDES below take precedence over auto-discovered files
 * and can point anywhere (e.g. a CDN URL or a custom path under public/).
 */
export const MANUAL_OVERRIDES: Record<string, Record<string, string>> = {
  player: {},
  outfits: {},
  accessories: {},
  monsters: {},
  mounts: {},
  spiritBeasts: {},
  artifacts: {},
  props: {},
};

type GeneratedMap = Record<string, Record<string, string>>;
const generated = generatedAssetsJson as GeneratedMap;

function mergeBucket(key: string): Record<string, string> {
  return {
    ...(generated[key] ?? {}),
    ...(MANUAL_OVERRIDES[key] ?? {}),
  };
}

export const ASSET_MANIFEST = {
  player: mergeBucket('player'),
  outfits: mergeBucket('outfits'),
  accessories: mergeBucket('accessories'),
  monsters: mergeBucket('monsters'),
  mounts: mergeBucket('mounts'),
  spiritBeasts: mergeBucket('spiritBeasts'),
  artifacts: mergeBucket('artifacts'),
  props: mergeBucket('props'),
};

export type AssetManifest = typeof ASSET_MANIFEST;

export function resolveAssetUrl(path: string): string {
  if (!path) return '';
  if (/^(https?:)?\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) return path;
  const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
  const clean = path.replace(/^\.\//, '').replace(/^\//, '');
  return `${base}${clean}`;
}
