/**
 * Finish markers use the same kilometre figures the KM column shows.
 * `updateTimingData` stores `lapFrom` and `lapTo` with `toFixed(2)`, so
 * comparisons against the course distance use those stored numbers.
 * Only the first song that crosses the finish is marked Finish: a later
 * overlapping start can still sit before the course distance.
 */
export type FinishMarker = "finish" | "after-finish";

export type FinishSongBounds = {
  lapFrom: number;
  lapTo: number;
};

export function finishMarkers(
  songs: readonly FinishSongBounds[],
  courseDistance: number
): Array<FinishMarker | null> {
  if (!(courseDistance > 0) || !playlistReachesFinish(songs, courseDistance)) {
    return songs.map(() => null);
  }

  let finishAssigned = false;
  return songs.map((song) => {
    if (song.lapFrom >= courseDistance) return "after-finish";
    if (
      !finishAssigned &&
      song.lapFrom < courseDistance &&
      song.lapTo >= courseDistance
    ) {
      finishAssigned = true;
      return "finish";
    }
    return null;
  });
}

export function spareSongsFollowFinish(
  markers: readonly (FinishMarker | null)[]
): boolean {
  const finishIndex = markers.indexOf("finish");
  if (finishIndex < 0) return false;
  return markers.slice(finishIndex + 1).includes("after-finish");
}

function playlistReachesFinish(
  songs: readonly FinishSongBounds[],
  courseDistance: number
): boolean {
  return songs.some((song) => song.lapTo >= courseDistance);
}
