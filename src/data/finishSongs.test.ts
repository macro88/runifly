import { describe, expect, it } from "vitest";
import { FIXTURE_TRACKS } from "../fixtures/playlist";
import type { RuniflySong } from "../hooks/useSpotifyPlaylist";
import { finishMarkers, spareSongsFollowFinish } from "./finishSongs";
import { buildTimeDistanceCurve, type HillSample } from "./hillCurve";
import { updateTimingData } from "./timing";

const PACE_SECONDS_PER_KM = 300;

function song(name: string, durationSeconds: number): RuniflySong {
  return {
    key: name,
    originalIndex: 0,
    name,
    artistName: "Fixture Artist",
    albumName: "Fixture Album",
    albumArt: "",
    songDuration: durationSeconds,
    raceTimeFrom: 0,
    raceTimeTo: 0,
    lapFrom: 0,
    lapTo: 0,
  };
}

function fixtureSongs(): RuniflySong[] {
  return FIXTURE_TRACKS.map((track) =>
    song(track.name, track.duration_ms / 1000)
  );
}

describe("finishMarkers", () => {
  it("marks the song that crosses the course distance as Finish", () => {
    const timed = updateTimingData(fixtureSongs(), PACE_SECONDS_PER_KM);

    expect(finishMarkers(timed, 1.2)).toEqual([null, "finish", "after-finish"]);
    expect(spareSongsFollowFinish(finishMarkers(timed, 1.2))).toBe(true);
  });

  it("treats a song that starts on the finish distance as After finish", () => {
    const timed = updateTimingData(fixtureSongs(), PACE_SECONDS_PER_KM);

    expect(timed[1].lapTo).toBe(1.4);
    expect(timed[2].lapFrom).toBe(1.4);
    expect(finishMarkers(timed, 1.4)).toEqual([null, "finish", "after-finish"]);
  });

  it("marks every later song that starts at or after the finish", () => {
    const songs = [
      { lapFrom: 0, lapTo: 1 },
      { lapFrom: 1, lapTo: 2.5 },
      { lapFrom: 2.5, lapTo: 3.2 },
      { lapFrom: 3.2, lapTo: 4 },
    ];

    expect(finishMarkers(songs, 2)).toEqual([
      null,
      "finish",
      "after-finish",
      "after-finish",
    ]);
    expect(spareSongsFollowFinish(finishMarkers(songs, 2))).toBe(true);
  });

  it("marks no song when the playlist never reaches the course", () => {
    const timed = updateTimingData(fixtureSongs(), PACE_SECONDS_PER_KM);

    expect(finishMarkers(timed, 4)).toEqual([null, null, null]);
    expect(finishMarkers(timed, 0)).toEqual([null, null, null]);
    expect(finishMarkers(timed, -1)).toEqual([null, null, null]);
    expect(spareSongsFollowFinish(finishMarkers(timed, 4))).toBe(false);
  });

  it("moves Finish when crossfade shifts the stored kilometres", () => {
    const plain = updateTimingData(fixtureSongs(), PACE_SECONDS_PER_KM);
    const faded = updateTimingData(fixtureSongs(), PACE_SECONDS_PER_KM, null, 12);

    expect(plain.map((entry) => [entry.lapFrom, entry.lapTo])).toEqual([
      [0, 0.6],
      [0.6, 1.4],
      [1.4, 1.7],
    ]);
    expect(faded.map((entry) => [entry.lapFrom, entry.lapTo])).toEqual([
      [0, 0.6],
      [0.56, 1.36],
      [1.32, 1.62],
    ]);
    expect(finishMarkers(plain, 1.4)).toEqual([null, "finish", "after-finish"]);
    expect(finishMarkers(faded, 1.4)).toEqual([null, null, "finish"]);
    expect(spareSongsFollowFinish(finishMarkers(faded, 1.4))).toBe(false);
  });

  it("moves Finish when hill adjustment shortens later kilometres", () => {
    const pace = 180;
    const samples: HillSample[] = [
      { distanceMetres: 1000, elevationGainMetres: 0 },
      { distanceMetres: 1000, elevationGainMetres: 0 },
      { distanceMetres: 1000, elevationGainMetres: 150 },
      { distanceMetres: 1000, elevationGainMetres: 0 },
    ];
    const curve = buildTimeDistanceCurve(samples, pace, 6);
    const flat = updateTimingData(fixtureSongs(), pace, null, 12);
    const hilled = updateTimingData(fixtureSongs(), pace, curve, 12);

    expect(flat.map((entry) => [entry.lapFrom, entry.lapTo])).toEqual([
      [0, 1],
      [0.93, 2.27],
      [2.2, 2.7],
    ]);
    expect(hilled.map((entry) => [entry.lapFrom, entry.lapTo])).toEqual([
      [0, 1],
      [0.93, 2.04],
      [2.03, 2.12],
    ]);
    expect(finishMarkers(flat, 2.15)).toEqual([null, "finish", "after-finish"]);
    expect(finishMarkers(hilled, 2.15)).toEqual([null, null, null]);
  });

  it("marks only the first overlapping song that crosses the finish", () => {
    const overlapping = [
      { lapFrom: 3.5, lapTo: 4.2 },
      { lapFrom: 3.9, lapTo: 4.6 },
      { lapFrom: 4.4, lapTo: 5 },
    ];

    expect(finishMarkers(overlapping, 4)).toEqual([
      "finish",
      null,
      "after-finish",
    ]);
  });
});
