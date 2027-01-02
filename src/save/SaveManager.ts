import { GAME_CONFIG } from '../core/GameConfig';
import type { SaveDataV1 } from '../core/types';
import { IndexedDBStorage } from './IndexedDBStorage';
import { validateAndMigrateSave } from './SaveSchema';

export type SaveLoadResult =
  | { status: 'ok'; data: SaveDataV1 }
  | { status: 'empty'; data: null }
  | { status: 'error'; data: null; error: unknown };

export class SaveManager {
  private readonly storage = new IndexedDBStorage();
  private lastWriteMs = 0;

  public async loadResult(): Promise<SaveLoadResult> {
    try {
      const raw = await this.storage.get<unknown>(GAME_CONFIG.SAVE.KEY);
      if (raw === null || raw === undefined) {
        return { status: 'empty', data: null };
      }
      const migrated = validateAndMigrateSave(raw);
      if (!migrated) {
        return { status: 'error', data: null, error: new Error('Dữ liệu lưu không hợp lệ') };
      }
      return { status: 'ok', data: migrated };
    } catch (err) {
      return { status: 'error', data: null, error: err };
    }
  }

  public async save(data: SaveDataV1, force = false): Promise<boolean> {
    const now = Date.now();
    if (!force && now - this.lastWriteMs < GAME_CONFIG.AUTO_SAVE_MIN_GAP_MS) {
      return false;
    }
    this.lastWriteMs = now;
    try {
      await this.storage.set(GAME_CONFIG.SAVE.KEY, { ...data, savedAt: now });
      return true;
    } catch {
      return false;
    }
  }

  public exportJson(data: SaveDataV1): string {
    return JSON.stringify(data, null, 2);
  }

  public importJson(json: string): SaveDataV1 | null {
    try {
      return validateAndMigrateSave(JSON.parse(json));
    } catch {
      return null;
    }
  }

  public async reset(): Promise<void> {
    await this.storage.delete(GAME_CONFIG.SAVE.KEY);
  }
}
