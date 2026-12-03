import type { WorkerStorage } from './storage.js';

export class FakeStorageProvider implements WorkerStorage {
  private objects = new Map<string, string>();

  deleteObject(_key: string): Promise<void> {
    this.objects.delete(_key);
    return Promise.resolve();
  }

  deleteMany(keys: string[]): Promise<void> {
    keys.forEach((k) => this.objects.delete(k));
    return Promise.resolve();
  }

  headObject(key: string): Promise<{ size: number } | null> {
    const obj = this.objects.get(key);
    if (!obj) return Promise.resolve(null);
    return Promise.resolve({ size: obj.length });
  }

  getObject(key: string): Promise<Buffer> {
    const obj = this.objects.get(key);
    if (!obj) return Promise.reject(new Error(`Key ${key} not found`));
    return Promise.resolve(Buffer.from(obj));
  }

  // Utilitaire pour les tests
  _set(key: string, body: string): void {
    this.objects.set(key, body);
  }
}
