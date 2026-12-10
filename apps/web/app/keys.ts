// Keys live in sessionStorage: kept while the tab is open, gone when it closes.
// Anything in browser storage is readable by script on this page, so this suits a local demo,
// not production. Storage can be unavailable (private mode), so every access is guarded.
export type SavedKey = { label: string; key: string };
const STORAGE = "docrag.keys";

export function loadSavedKeys(): SavedKey[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(STORAGE) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((k) => typeof k?.key === "string" && typeof k?.label === "string") : [];
  } catch {
    return [];
  }
}

export function saveKeys(keys: SavedKey[]): void {
  try {
    sessionStorage.setItem(STORAGE, JSON.stringify(keys));
  } catch {
    // Storage blocked: keys still work until the page reloads.
  }
}
