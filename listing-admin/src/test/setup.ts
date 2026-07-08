import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// Node >= 22 defines an experimental `localStorage`/`sessionStorage` global
// that is `undefined` unless Node is started with --localstorage-file.
// Because the key already exists on globalThis, Vitest's jsdom environment
// does not copy jsdom's real Storage over it — so under Node 26 every
// component touching theme/filter persistence crashed with
// "Cannot read properties of undefined (reading 'setItem')".
// Replace the dead globals with an in-memory Storage, cleared between tests.
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

for (const name of ["localStorage", "sessionStorage"] as const) {
  if (globalThis[name] == null) {
    Object.defineProperty(globalThis, name, {
      value: new MemoryStorage(),
      configurable: true,
      writable: true,
    });
  }
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
