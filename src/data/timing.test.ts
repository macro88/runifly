import { describe, expect, it } from "vitest";
import { FIXTURE_TRACKS } from "../fixtures/playlist";
import type { RuniflySong } from "../hooks/useSpotifyPlaylist";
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

describe("updateTimingData", () => {
  it("matches the hand calculation for the fixture tracks at 5:00/km", () => {
    const input = FIXTURE_TRACKS.map((track) =>
      song(track.name, track.duration_ms / 1000)
    );

    const timed = updateTimingData(input, PACE_SECONDS_PER_KM);

    // Today's baseline. A timing-formula change must update these figures
    // and the browser expectations in .cursor/skills/verify-runifly together.
    // Warm Up 180s, The Climb 240s, Easy Descent 90.5s.
    // Race times are cumulative seconds, then toFixed(2).
    // Kilometres are that rounded boundary / 300, then toFixed(2):
    // 0, 180/300 = 0.60, 420/300 = 1.40, 510.5/300 = 1.7016… → 1.70.
    expect(
      timed.map((entry) => ({
        name: entry.name,
        raceTimeFrom: entry.raceTimeFrom,
        raceTimeTo: entry.raceTimeTo,
        lapFrom: entry.lapFrom,
        lapTo: entry.lapTo,
      }))
    ).toEqual([
      {
        name: "Warm Up",
        raceTimeFrom: 0,
        raceTimeTo: 180,
        lapFrom: 0,
        lapTo: 0.6,
      },
      {
        name: "The Climb",
        raceTimeFrom: 180,
        raceTimeTo: 420,
        lapFrom: 0.6,
        lapTo: 1.4,
      },
      {
        name: "Easy Descent",
        raceTimeFrom: 420,
        raceTimeTo: 510.5,
        lapFrom: 1.4,
        lapTo: 1.7,
      },
    ]);
  });

  it("does not mutate the songs it was given", () => {
    const input = FIXTURE_TRACKS.map((track) =>
      song(track.name, track.duration_ms / 1000)
    );
    const before = structuredClone(input);

    updateTimingData(input, PACE_SECONDS_PER_KM);

    expect(input).toEqual(before);
  });

  it("leaves timing unchanged when the crossfade is 0 or missing", () => {
    const input = FIXTURE_TRACKS.map((track) =>
      song(track.name, track.duration_ms / 1000)
    );
    const baseline = updateTimingData(input, PACE_SECONDS_PER_KM);

    expect(updateTimingData(input, PACE_SECONDS_PER_KM, null, 0)).toEqual(baseline);
    expect(updateTimingData(input, PACE_SECONDS_PER_KM, null, null)).toEqual(
      baseline
    );
    expect(updateTimingData(input, PACE_SECONDS_PER_KM, undefined)).toEqual(
      baseline
    );
  });

  it("starts each later song 12 seconds earlier per song before it", () => {
    const input = FIXTURE_TRACKS.map((track) =>
      song(track.name, track.duration_ms / 1000)
    );
    const plain = updateTimingData(input, PACE_SECONDS_PER_KM);
    const faded = updateTimingData(input, PACE_SECONDS_PER_KM, null, 12);

    // Warm Up 180s stays put. The Climb starts 12s earlier, Easy Descent 24s.
    // Ends stay a full song length after the shifted start.
    // 168/300 = 0.56, 408/300 = 1.36, 396/300 = 1.32,
    // 486.5/300 = 1.6216… → 1.62.
    expect(faded[0].raceTimeFrom).toBe(plain[0].raceTimeFrom);
    expect(faded[1].raceTimeFrom).toBe(plain[1].raceTimeFrom - 12);
    expect(faded[2].raceTimeFrom).toBe(plain[2].raceTimeFrom - 24);
    expect(
      faded.map((entry) => ({
        name: entry.name,
        raceTimeFrom: entry.raceTimeFrom,
        raceTimeTo: entry.raceTimeTo,
        lapFrom: entry.lapFrom,
        lapTo: entry.lapTo,
      }))
    ).toEqual([
      {
        name: "Warm Up",
        raceTimeFrom: 0,
        raceTimeTo: 180,
        lapFrom: 0,
        lapTo: 0.6,
      },
      {
        name: "The Climb",
        raceTimeFrom: 168,
        raceTimeTo: 408,
        lapFrom: 0.56,
        lapTo: 1.36,
      },
      {
        name: "Easy Descent",
        raceTimeFrom: 396,
        raceTimeTo: 486.5,
        lapFrom: 1.32,
        lapTo: 1.62,
      },
    ]);
    expect(updateTimingData(faded, PACE_SECONDS_PER_KM, null, 12)).toEqual(faded);
  });

  it("shifts song 40 by 39 crossfades", () => {
    const input = Array.from({ length: 40 }, (_, index) =>
      song(`Song ${index + 1}`, 180)
    );
    const plain = updateTimingData(input, PACE_SECONDS_PER_KM);
    const faded = updateTimingData(input, PACE_SECONDS_PER_KM, null, 12);

    expect(plain[39].raceTimeFrom - faded[39].raceTimeFrom).toBe(39 * 12);
    expect(faded[39].raceTimeFrom).toBe(39 * 180 - 39 * 12);
  });

  it("applies hill adjustment on top of the shifted starts", () => {
    const pace = 180;
    const samples: HillSample[] = [
      { distanceMetres: 1000, elevationGainMetres: 0 },
      { distanceMetres: 1000, elevationGainMetres: 0 },
      { distanceMetres: 1000, elevationGainMetres: 150 },
      { distanceMetres: 1000, elevationGainMetres: 0 },
    ];
    const curve = buildTimeDistanceCurve(samples, pace, 6);
    const input = FIXTURE_TRACKS.map((track) =>
      song(track.name, track.duration_ms / 1000)
    );
    const flat = updateTimingData(input, pace, null, 12);
    const hilled = updateTimingData(input, pace, curve, 12);

    expect(hilled.map((entry) => entry.raceTimeFrom)).toEqual(
      flat.map((entry) => entry.raceTimeFrom)
    );
    expect(hilled.map((entry) => entry.raceTimeTo)).toEqual(
      flat.map((entry) => entry.raceTimeTo)
    );
    // Flat at 3:00 with a 12s crossfade: 0-1, 0.93-2.27, 2.2-2.7.
    // The climb starts at 360s / 2 km. 408s is 48/1080 along that
    // kilometre, which is 2.04. 396s is 2.03 and 486.5s is 2.12.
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
    expect(hilled[1].lapTo).toBeLessThan(flat[1].lapTo);
    expect(updateTimingData(input, pace, curve, 0)).toEqual(
      updateTimingData(input, pace, curve)
    );
  });

  it("does not start the next song before a song shorter than the crossfade", () => {
    const leading = updateTimingData(
      [song("Short", 5), song("After", 100)],
      PACE_SECONDS_PER_KM,
      null,
      12
    );
    expect(leading[0].raceTimeFrom).toBe(0);
    expect(leading[0].raceTimeTo).toBe(5);
    expect(leading[1].raceTimeFrom).toBe(0);
    expect(leading[1].raceTimeTo).toBe(100);

    const middle = updateTimingData(
      [song("Long", 100), song("Short", 5), song("After", 80)],
      PACE_SECONDS_PER_KM,
      null,
      12
    );
    expect(middle[0].raceTimeFrom).toBe(0);
    expect(middle[1].raceTimeFrom).toBe(88);
    expect(middle[2].raceTimeFrom).toBe(88);
    expect(middle[2].raceTimeFrom).toBeGreaterThanOrEqual(middle[1].raceTimeFrom);
    expect(middle[2].raceTimeTo).toBe(168);
  });
});
