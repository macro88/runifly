export const CROSSFADE_STORAGE_KEY = "runifly-spotify-crossfade-seconds";
export const CROSSFADE_MAX_SECONDS = 12;

export function readStoredCrossfade(): number | null {
  const raw = window.localStorage.getItem(CROSSFADE_STORAGE_KEY);
  if (raw === null) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > CROSSFADE_MAX_SECONDS) {
    return null;
  }
  return value;
}

export function writeStoredCrossfade(value: number | null): void {
  if (value === null) {
    window.localStorage.removeItem(CROSSFADE_STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(CROSSFADE_STORAGE_KEY, String(value));
}

export function storedCrossfadeFromInput(value: number | string | null): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  if (value === null || value === "" || !Number.isFinite(parsed)) return null;
  return Math.min(CROSSFADE_MAX_SECONDS, Math.max(0, Math.round(parsed)));
}
