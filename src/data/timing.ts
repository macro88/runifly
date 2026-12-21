import type { RuniflySong } from "../hooks/useSpotifyPlaylist";
import { kilometresAtTime, type TimeDistanceCurve } from "./hillCurve";

/**
 * Pace is seconds per kilometre. Durations and race times are seconds.
 * Kilometres are the rounded race-time boundary divided by pace.
 * A hill curve replaces that division, using the shifted race times.
 * Each boundary is rounded with toFixed(2). The running total stays
 * unrounded, so later songs do not inherit that rounding.
 * A positive crossfade overlaps the next song. That overlap is subtracted
 * from this song's length before the length is added, and it is capped at
 * the song length so the next song cannot start earlier than this one.
 * Zero or a missing crossfade leaves the running total unchanged.
 */
export function updateTimingData(
  songs: RuniflySong[],
  pace: number,
  curve?: TimeDistanceCurve | null,
  crossfadeSeconds?: number | null
): RuniflySong[] {
  let cumlTime = 0;
  const fade =
    crossfadeSeconds != null && crossfadeSeconds > 0 ? crossfadeSeconds : 0;

  return songs.map((song) => {
    const raceTimeFrom = parseFloat(cumlTime.toFixed(2));
    const raceTimeTo = parseFloat((cumlTime + song.songDuration).toFixed(2));
    const lapFrom = parseFloat(kilometres(raceTimeFrom, pace, curve).toFixed(2));
    const lapTo = parseFloat(kilometres(raceTimeTo, pace, curve).toFixed(2));
    const overlap = Math.min(fade, song.songDuration);
    cumlTime += song.songDuration - overlap;

    return {
      ...song,
      raceTimeFrom,
      raceTimeTo,
      lapFrom,
      lapTo,
    };
  });
}

function kilometres(
  raceTimeSeconds: number,
  pace: number,
  curve?: TimeDistanceCurve | null
): number {
  if (!curve) return raceTimeSeconds / pace;
  return kilometresAtTime(curve, raceTimeSeconds);
}
