import { Debouncer } from "@tanstack/react-pacer";
import * as Equal from "effect/Equal";
import type { PersistStorage, StorageValue } from "zustand/middleware";

export interface StateStorage<R = unknown> {
  getItem: (name: string) => string | null | Promise<string | null>;
  setItem: (name: string, value: string) => R;
  removeItem: (name: string) => R;
}

export interface DeferredStorage<TValue> {
  getItem: (name: string) => string | null | Promise<string | null>;
  setItem: (name: string, value: TValue) => void;
  removeItem: (name: string) => void;
  /** Returns false when `serialize` deferred the pending write. */
  flush: () => boolean;
}

export function createMemoryStorage(): StateStorage {
  const store = new Map<string, string>();
  return {
    getItem: (name) => store.get(name) ?? null,
    setItem: (name, value) => {
      store.set(name, value);
    },
    removeItem: (name) => {
      store.delete(name);
    },
  };
}

function isStateStorage(
  storage: Partial<StateStorage> | null | undefined,
): storage is StateStorage {
  return (
    storage !== null &&
    storage !== undefined &&
    typeof storage.getItem === "function" &&
    typeof storage.setItem === "function" &&
    typeof storage.removeItem === "function"
  );
}

export function resolveStorage(storage: Partial<StateStorage> | null | undefined): StateStorage {
  if (!isStateStorage(storage)) return createMemoryStorage();
  const fallback = createMemoryStorage();
  const shadowedNames = new Set<string>();
  return {
    getItem: (name) => {
      if (shadowedNames.has(name)) return fallback.getItem(name);
      try {
        return storage.getItem(name);
      } catch {
        return fallback.getItem(name);
      }
    },
    setItem: (name, value) => {
      try {
        const result = storage.setItem(name, value);
        shadowedNames.delete(name);
        fallback.removeItem(name);
        return result;
      } catch {
        shadowedNames.add(name);
        fallback.setItem(name, value);
        return undefined;
      }
    },
    removeItem: (name) => {
      fallback.removeItem(name);
      try {
        const result = storage.removeItem(name);
        shadowedNames.delete(name);
        return result;
      } catch {
        shadowedNames.add(name);
        return undefined;
      }
    },
  };
}

export function createDeferredStorage<TValue>(
  baseStorage: Partial<StateStorage> | null | undefined,
  serialize: (value: TValue) => string | null,
  debounceMs: number = 300,
): DeferredStorage<TValue> {
  const resolvedStorage = resolveStorage(baseStorage);
  let pending: { name: string; value: TValue } | undefined;
  const writePending = () => {
    if (!pending) return true;
    const text = serialize(pending.value);
    if (text === null) return false;
    resolvedStorage.setItem(pending.name, text);
    pending = undefined;
    return true;
  };
  const debouncedSetItem = new Debouncer(writePending, { wait: debounceMs });

  return {
    getItem: (name) => resolvedStorage.getItem(name),
    setItem: (name, value) => {
      pending = { name, value };
      debouncedSetItem.maybeExecute();
    },
    removeItem: (name) => {
      debouncedSetItem.cancel();
      pending = undefined;
      resolvedStorage.removeItem(name);
    },
    flush: () => {
      debouncedSetItem.cancel();
      return writePending();
    },
  };
}

/** Applies only the entries `local` changed since `baseline` over what other tabs stored. */
export function mergeTabRecord<V>(
  stored: Readonly<Record<string, V>> | undefined,
  local: Readonly<Record<string, V>>,
  baseline: Readonly<Record<string, V>>,
  mergeChanged?: (value: V, previous: V, stored: V | undefined, key: string) => V,
): Record<string, V> {
  const merged = { ...stored };
  for (const key of new Set([...Object.keys(local), ...Object.keys(baseline)])) {
    if (Equal.equals(local[key], baseline[key])) continue;
    const value = local[key];
    if (value === undefined) delete merged[key];
    else if (mergeChanged && baseline[key] !== undefined)
      merged[key] = mergeChanged(value, baseline[key], stored?.[key], key);
    else merged[key] = value;
  }
  return merged;
}

function dedupeByKey<T>(items: ReadonlyArray<T>, keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Applies only the keyed items `local` added, edited, or removed since `baseline` over `stored`. */
export function mergeTabArray<T>(
  stored: ReadonlyArray<T> | undefined,
  local: ReadonlyArray<T>,
  baseline: ReadonlyArray<T>,
  keyOf: (item: T) => string,
): T[] {
  if (Equal.equals(local, baseline)) return dedupeByKey(stored ?? local, keyOf);
  if (stored === undefined || Equal.equals(stored, baseline)) return dedupeByKey(local, keyOf);

  const baselineByKey = new Map(baseline.map((item) => [keyOf(item), item]));
  const localByKey = new Map(local.map((item) => [keyOf(item), item]));
  const merged: T[] = [];
  const seen = new Set<string>();

  for (const item of stored) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    const baseItem = baselineByKey.get(key);
    const localItem = localByKey.get(key);
    if (localItem === undefined) {
      if (baseItem !== undefined) continue;
      merged.push(item);
      seen.add(key);
      continue;
    }
    merged.push(baseItem !== undefined && !Equal.equals(localItem, baseItem) ? localItem : item);
    seen.add(key);
  }
  for (const item of local) {
    const key = keyOf(item);
    if (seen.has(key) || baselineByKey.has(key)) continue;
    merged.push(item);
    seen.add(key);
  }
  return merged;
}

type KeyedItem = { readonly id: string };
type TabMergedField = Record<string, unknown> | ReadonlyArray<KeyedItem>;
type RecordFields = Record<string, TabMergedField>;

function isKeyedItem(value: unknown): value is KeyedItem {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof (value as { readonly id: unknown }).id === "string"
  );
}

function isTabRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readKeyedItems(value: unknown): ReadonlyArray<KeyedItem> | undefined {
  return Array.isArray(value) ? value.filter(isKeyedItem) : undefined;
}

/** Local storage for a store of keyed records (and id-keyed lists) that keeps other tabs' edits. */
export function createTabMergedStorage(
  baseStorage?: Partial<StateStorage> | null,
): PersistStorage<RecordFields> & {
  /** Also drops an entry that only another tab saved, with the next write. */
  forget: (key: string) => void;
} {
  const fallback = baseStorage ? resolveStorage(baseStorage) : createMemoryStorage();
  const storage = () =>
    baseStorage ? fallback : typeof window === "undefined" ? fallback : window.localStorage;
  const parse = (text: unknown) =>
    typeof text === "string" ? (JSON.parse(text) as StorageValue<RecordFields> | null) : null;
  /** This tab's own state as of its last read or write; entries it still matches were not edited here. */
  let baseline: StorageValue<RecordFields> | null = null;
  let lastWrite: { text: string; value: StorageValue<RecordFields> } | null = null;
  const forgotten = new Set<string>();

  const readStored = (text: unknown): StorageValue<RecordFields> | null => {
    if (lastWrite !== null && text === lastWrite.text) return lastWrite.value;
    try {
      return parse(text);
    } catch {
      return null;
    }
  };

  return {
    getItem: (name) => {
      baseline = null;
      let text: unknown = null;
      try {
        text = storage().getItem(name);
      } catch {}
      return (baseline = readStored(text));
    },
    setItem: (name, value) => {
      if (forgotten.size === 0 && baseline && Equal.equals(baseline, value)) return;
      try {
        // A failed read or write leaves the baseline alone, so the next change saves this one too.
        const stored = readStored(storage().getItem(name));
        const state: RecordFields = { ...value.state };
        const storedState =
          stored && stored.version === value.version && isTabRecord(stored.state)
            ? stored.state
            : null;
        const baselineState = baseline && isTabRecord(baseline.state) ? baseline.state : null;
        for (const [field, local] of Object.entries(value.state)) {
          if (Array.isArray(local)) {
            const localItems = local.filter(isKeyedItem);
            state[field] = storedState
              ? mergeTabArray(
                  readKeyedItems(storedState[field]),
                  localItems,
                  readKeyedItems(baselineState?.[field]) ?? [],
                  (item) => item.id,
                )
              : dedupeByKey(localItems, (item) => item.id);
            continue;
          }
          if (!isTabRecord(local)) continue;
          if (storedState) {
            const storedField = storedState[field];
            const baselineField = baselineState?.[field];
            const mergedRecord = mergeTabRecord(
              isTabRecord(storedField) ? storedField : undefined,
              local,
              isTabRecord(baselineField) ? baselineField : {},
            );
            for (const key of forgotten) delete mergedRecord[key];
            state[field] = mergedRecord;
          } else if (forgotten.size > 0) {
            const cleaned = { ...local };
            for (const key of forgotten) delete cleaned[key];
            state[field] = cleaned;
          }
        }
        const merged = { ...value, state };
        const text = JSON.stringify(merged);
        storage().setItem(name, text);
        lastWrite = { text, value: merged };
        baseline = value;
        forgotten.clear();
      } catch {}
    },
    removeItem: (name) => {
      baseline = null;
      try {
        storage().removeItem(name);
      } catch {}
    },
    forget: (key) => void forgotten.add(key),
  };
}
