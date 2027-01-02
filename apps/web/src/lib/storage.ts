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
  /** The write stays pending when `serialize` deferred it or storage refused it. */
  flush: () => "saved" | "deferred" | "refused";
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
  /** `setItem` returns false when it could not save, which keeps the write for the next flush. */
  baseStorage: Partial<StateStorage> | null | undefined,
  serialize: (value: TValue) => string | null,
  debounceMs: number = 300,
): DeferredStorage<TValue> {
  const resolvedStorage = resolveStorage(baseStorage);
  let pending: { name: string; value: TValue } | undefined;
  const writePending = () => {
    if (!pending) return "saved";
    const text = serialize(pending.value);
    if (text === null) return "deferred";
    if (resolvedStorage.setItem(pending.name, text) === false) return "refused";
    pending = undefined;
    return "saved";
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
function mergeTabArray<T>(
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

type SavedField = Record<string, unknown> | string | ReadonlyArray<KeyedItem>;
type SavedFields = Record<string, SavedField>;

const recordOf = (field: SavedField | undefined) => (isTabRecord(field) ? field : {});

/** Local storage for a store of keyed records that keeps the entries other tabs saved. */
export function createTabMergedStorage(options?: {
  readonly storage?: StateStorage;
  /** Each companion entry is saved from the same tab as the source entry it describes. */
  readonly pairedFields?: ReadonlyArray<readonly [sourceField: string, companionField: string]>;
}): PersistStorage<SavedFields> & {
  /**
   * Saves what this tab holds for a record key, or for a field with one value, with the next write:
   * also when it did not change here, and also when this tab holds nothing for it. Naming a record
   * field leaves the key's entries in the other fields to the merge.
   */
  claim: (key: string, recordField?: string) => void;
} {
  const memory = createMemoryStorage();
  const storage = () =>
    options?.storage ?? (typeof window === "undefined" ? memory : window.localStorage);
  const parse = (text: unknown) =>
    typeof text === "string" ? (JSON.parse(text) as StorageValue<SavedFields> | null) : null;
  /** This tab's own state as of its last read or write; entries it still matches were not edited here. */
  let baseline: StorageValue<SavedFields> | null = null;
  let lastWrite: { text: string; value: StorageValue<SavedFields> } | null = null;
  /** Stored text without entries from other tabs. While it is still stored there is nothing to merge. */
  let ownText: string | null = null;
  /** Claimed keys by the record field they were claimed for; `undefined` holds those for every field. */
  const claimed = new Map<string | undefined, Set<string>>();

  const readStored = (text: unknown) => {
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
      ownText = null;
      let text: unknown = null;
      try {
        text = storage().getItem(name);
      } catch {}
      baseline = readStored(text);
      if (typeof text === "string") ownText = text;
      return baseline;
    },
    setItem: (name, value) => {
      try {
        // A failed read or write leaves the baseline alone, so the next change saves this one too.
        const storedText = storage().getItem(name);
        const own = storedText === ownText;
        if (!own && claimed.size === 0 && baseline && Equal.equals(baseline, value)) return;
        const stored = own ? null : readStored(storedText);
        const merges =
          stored !== null && stored.version === value.version && isTabRecord(stored.state);
        const state: SavedFields = { ...value.state };
        for (const [field, local] of Object.entries(value.state)) {
          if (Array.isArray(local)) {
            const items = local.filter(isKeyedItem);
            state[field] = merges
              ? mergeTabArray(
                  readKeyedItems(stored.state[field]),
                  items,
                  readKeyedItems(baseline?.state?.[field]) ?? [],
                  (item) => item.id,
                )
              : dedupeByKey(items, (item) => item.id);
            continue;
          }
          if (!merges) continue;
          if (typeof local === "string") {
            const previous = stored.state[field];
            if (!claimed.get(undefined)?.has(field) && typeof previous === "string")
              state[field] = previous;
            continue;
          }
          if (!isTabRecord(local)) continue;
          const entries = mergeTabRecord(
            recordOf(stored.state[field]),
            local,
            recordOf(baseline?.state?.[field]),
          );
          for (const keys of [claimed.get(undefined), claimed.get(field)]) {
            for (const key of keys ?? []) {
              if (key in local) entries[key] = local[key];
              else delete entries[key];
            }
          }
          state[field] = entries;
        }
        if (merges) {
          for (const [sourceField, companionField] of options?.pairedFields ?? []) {
            const local = recordOf(value.state[sourceField]);
            const previous = recordOf(baseline?.state?.[sourceField]);
            const companion = recordOf(state[companionField]);
            state[companionField] = companion;
            for (const key of new Set([
              ...Object.keys(recordOf(state[sourceField])),
              ...Object.keys(previous),
            ])) {
              const changed = !Equal.equals(local[key], previous[key]);
              const paired = recordOf((changed ? value : stored).state[companionField])[key];
              if (companion[key] === paired) continue;
              if (!changed && Equal.equals(local[key], recordOf(stored.state[sourceField])[key]))
                continue;
              if (paired === undefined) delete companion[key];
              else companion[key] = paired;
            }
          }
        }
        const merged = { ...value, state };
        const text = JSON.stringify(merged);
        if (text !== storedText) storage().setItem(name, text);
        lastWrite = { text, value: merged };
        ownText = merges ? null : text;
        baseline = value;
        claimed.clear();
      } catch {}
    },
    removeItem: (name) => {
      baseline = null;
      ownText = null;
      try {
        storage().removeItem(name);
      } catch {}
    },
    claim: (key, recordField) => {
      const keys = claimed.get(recordField);
      if (keys) keys.add(key);
      else claimed.set(recordField, new Set([key]));
    },
  };
}
