import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ASSET_MANIFEST, resolveAssetUrl } from './assetManifest';

export type AssetCategory = keyof typeof ASSET_MANIFEST;

export interface ModelTemplate {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

function disposeMaterial(material: THREE.Material): void {
  const mat = material as unknown as Record<string, unknown>;
  for (const key of Object.keys(mat)) {
    const value = mat[key];
    if (value && typeof value === 'object' && 'isTexture' in (value as Record<string, unknown>)) {
      (value as THREE.Texture).dispose();
    }
  }
  material.dispose();
}

/**
 * Loads GLB templates declared in ASSET_MANIFEST and returns cloned scene graphs.
 * Missing/empty manifest entries are skipped (caller falls back to procedural models).
 */
export class ModelRegistry {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<string, ModelTemplate>();
  private readonly failed = new Set<string>();

  public getTemplate(category: AssetCategory, key: string): ModelTemplate | null {
    return this.templates.get(`${category}:${key}`) ?? null;
  }

  public has(category: AssetCategory, key: string): boolean {
    return this.templates.has(`${category}:${key}`);
  }

  /**
   * Preload all non-empty manifest entries. Never throws; failures are logged and skipped.
   */
  public async preload(
    onProgress?: (loaded: number, total: number, label: string) => void
  ): Promise<void> {
    const jobs: Array<{ category: AssetCategory; key: string; url: string; label: string }> = [];
    (Object.keys(ASSET_MANIFEST) as AssetCategory[]).forEach((category) => {
      const bucket = ASSET_MANIFEST[category] as Record<string, string>;
      for (const [key, rawPath] of Object.entries(bucket)) {
        if (!rawPath || !rawPath.trim()) continue;
        jobs.push({ category, key, url: resolveAssetUrl(rawPath), label: `${category}/${key}` });
      }
    });

    const total = jobs.length;
    let loaded = 0;
    if (total === 0) {
      onProgress?.(1, 1, 'No GLB assets configured (using procedural models)');
      return;
    }

    for (const job of jobs) {
      try {
        const gltf = await this.loader.loadAsync(job.url);
        const scene = gltf.scene as THREE.Group;
        this.prepareTemplateScene(scene);
        this.templates.set(`${job.category}:${job.key}`, {
          scene,
          animations: (gltf.animations ?? []).slice(),
        });
      } catch (err) {
        this.failed.add(`${job.category}:${job.key}`);
        // Keep going so one bad asset does not block the game.
        console.warn(`[ModelRegistry] Failed to load ${job.label} (${job.url})`, err);
      } finally {
        loaded += 1;
        onProgress?.(loaded, total, job.label);
      }
    }
  }

  /**
   * Clone a template scene for in-game use. Returns null when no template exists.
   */
  public clone(category: AssetCategory, key: string): THREE.Group | null {
    const tpl = this.templates.get(`${category}:${key}`);
    if (!tpl) return null;

    // SkeletonUtils.clone preserves skinned mesh bindings; it also works fine for static meshes.
    const root = cloneSkeleton(tpl.scene) as THREE.Group;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if ((mesh as unknown as { isMesh?: boolean }).isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // Keep original materials; they are shared with template (safe & memory-friendly).
      }
    });
    root.userData.__assetKey = `${category}:${key}`;
    root.userData.__assetAnimations = tpl.animations;
    return root;
  }

  /**
   * Creates an AnimationMixer and maps embedded GLTF clips to an instance root.
   */
  public createMixerForInstance(root: THREE.Group): {
    mixer: THREE.AnimationMixer;
    clipsByName: Map<string, THREE.AnimationClip>;
  } {
    const mixer = new THREE.AnimationMixer(root);
    const clipsByName = new Map<string, THREE.AnimationClip>();
    const rawClips = (root.userData.__assetAnimations as THREE.AnimationClip[] | undefined) ?? [];
    for (let i = 0; i < rawClips.length; i++) {
      const clip = rawClips[i];
      if (clip.name) {
        clipsByName.set(clip.name.toLowerCase(), clip);
      }
    }
    return { mixer, clipsByName };
  }

  /**
   * Disposes an instantiated object safely: shared template geometries/materials
   * are preserved while non-template procedural resources are disposed.
   */
  public static disposeInstance(root: THREE.Object3D): void {
    const isTemplateClone = Boolean(root.userData?.__assetKey);
    if (isTemplateClone) return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
      mesh.geometry?.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) disposeMaterial(mat[i]);
      } else if (mat) {
        disposeMaterial(mat);
      }
    });
  }

  /**
   * Find a named object inside a cloned asset. Supports:
   * - exact name
   * - suffix match (useful when exporters prefix names)
   * - case-insensitive exact match
   */
  public static findNode(root: THREE.Object3D, name: string): THREE.Object3D | null {
    const exact = root.getObjectByName(name);
    if (exact) return exact;
    const lower = name.toLowerCase();
    let suffixMatch: THREE.Object3D | null = null;
    let ciMatch: THREE.Object3D | null = null;
    root.traverse((obj) => {
      if (suffixMatch && ciMatch) return;
      const n = obj.name || '';
      if (!ciMatch && n.toLowerCase() === lower) ciMatch = obj;
      if (!suffixMatch && (n === name || n.endsWith(`_${name}`) || n.endsWith(`:${name}`) || n.endsWith(`.${name}`))) {
        suffixMatch = obj;
      }
    });
    return suffixMatch ?? ciMatch;
  }

  public static findNodeByAnyName(root: THREE.Object3D, names: string[]): THREE.Object3D | null {
    for (let i = 0; i < names.length; i++) {
      const found = ModelRegistry.findNode(root, names[i]);
      if (found) return found;
    }
    return null;
  }

  /**
   * Collect all mesh materials from a node subtree (for hit flash, tinting, etc.).
   */
  public static collectMeshMaterials(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
    const out: THREE.MeshStandardMaterial[] = [];
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) {
          const m = mat[i];
          if ((m as unknown as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial) {
            out.push(m as THREE.MeshStandardMaterial);
          }
        }
      } else if (mat && (mat as unknown as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial) {
        out.push(mat as THREE.MeshStandardMaterial);
      }
    });
    return out;
  }

  private prepareTemplateScene(scene: THREE.Group): void {
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if ((mesh as unknown as { isMesh?: boolean }).isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // Ensure unique material instances for meshes that may be tinted at runtime (hit flash clones still needed by caller).
        // Keep shared here for memory; callers clone materials only where they mutate (monster hit flash).
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => m);
        }
      }
      // Normalize empty names to avoid accidental getObjectByName('') hits.
      if (typeof obj.name !== 'string') obj.name = '';
    });
  }

  public dispose(): void {
    this.templates.forEach((tpl) => {
      tpl.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if ((mesh as unknown as { isMesh?: boolean }).isMesh) {
          mesh.geometry?.dispose();
          const mat = mesh.material;
          if (Array.isArray(mat)) mat.forEach((m) => disposeMaterial(m));
          else if (mat) disposeMaterial(mat);
        }
      });
    });
    this.templates.clear();
    this.failed.clear();
  }
}
