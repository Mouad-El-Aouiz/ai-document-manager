import type { WorkerStorage } from './storage.js';

export class FakeStorageProvider implements WorkerStorage {
  private objects = new Map<string, string>();

  deleteObject(): Promise<void> {
    return Promise.resolve();
  }
  deleteMany(): Promise<void> {
    return Promise.resolve();
  }
  headObject(): Promise<{ size: number } | null> {
    return Promise.resolve(null);
  }

  getObject(key: string): Promise<Buffer> {
    const obj = this.objects.get(key);
    if (!obj) return Promise.reject(new Error(`Key ${key} not found`));
    return Promise.resolve(Buffer.from(obj));
  }

  // Accepte 3 args (comme le fake de l'API), ignore le contentType
  _set(key: string, body: string, _contentType?: string): void {
    this.objects.set(key, body);
  }
}
