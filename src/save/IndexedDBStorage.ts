import { GAME_CONFIG } from '../core/GameConfig';

export class IndexedDBStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(GAME_CONFIG.SAVE.DB_NAME, GAME_CONFIG.SAVE.DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(GAME_CONFIG.SAVE.STORE_NAME)) {
          db.createObjectStore(GAME_CONFIG.SAVE.STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }

  public async get<T>(key: string): Promise<T | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GAME_CONFIG.SAVE.STORE_NAME, 'readonly');
      const req = tx.objectStore(GAME_CONFIG.SAVE.STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  public async set<T>(key: string, value: T): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GAME_CONFIG.SAVE.STORE_NAME, 'readwrite');
      const req = tx.objectStore(GAME_CONFIG.SAVE.STORE_NAME).put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  public async delete(key: string): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GAME_CONFIG.SAVE.STORE_NAME, 'readwrite');
      const req = tx.objectStore(GAME_CONFIG.SAVE.STORE_NAME).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }
}
