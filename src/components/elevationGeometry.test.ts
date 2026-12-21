import { describe, expect, it } from "vitest";
import { createFakeGpx } from "../utils/gpxUtils";
import {
  courseKilometres,
  elevationSamples,
  kilometreAtPlotX,
  kilometreX,
  songAtKilometre,
  songStartLines,
  wholeKilometreTicks,
} from "./elevationGeometry";

describe("elevation chart geometry", () => {
  it("places a kilometre by its share of a fractional route", () => {
    const course = createFakeGpx("out", 1.6, 300);
    const routeKilometres = courseKilometres(course.points);
    const width = 1600;

    expect(routeKilometres).toBe(1.6);
    expect(course.laps.map((lap) => lap.totalDistance)).toEqual([1000, 600]);
    expect(elevationSamples(course.points).map((sample) => sample.kilometre)).toEqual([
      0, 1, 1.6,
    ]);

    expect(kilometreX(0, routeKilometres, width)).toBe(0);
    expect(kilometreX(0.6, routeKilometres, width)).toBeCloseTo(600, 5);
    expect(kilometreX(1, routeKilometres, width)).toBeCloseTo(1000, 5);
    expect(kilometreX(1.4, routeKilometres, width)).toBeCloseTo(1400, 5);
    expect(kilometreX(1.6, routeKilometres, width)).toBe(width);
    expect(
      kilometreX(1.6, routeKilometres, width) - kilometreX(1, routeKilometres, width)
    ).toBeCloseTo(600, 5);
  });

  it("keeps axis labels on whole kilometres for a short route", () => {
    expect(wholeKilometreTicks(1.2)).toEqual([0, 1]);
    expect(wholeKilometreTicks(1.6)).toEqual([0, 1]);
    expect(wholeKilometreTicks(4)).toEqual([0, 1, 2, 3, 4]);
    expect(wholeKilometreTicks(0.6)).toEqual([0]);
  });

  it("plots the generated 42.196 km course from 0 through the final 196 m", () => {
    const course = createFakeGpx("fake", 42.196, 5);
    const series = elevationSamples(course.points);
    const kilometres = series.map((sample) => sample.kilometre);
    const wholeKilometres = kilometres.filter((kilometre) =>
      Number.isInteger(kilometre)
    );

    expect(course.points[0].totalDistance).toBe(0);
    expect(series[0]).toEqual({
      kilometre: 0,
      elevation: course.points[0].elevation,
    });
    expect(series[1]?.kilometre).toBe(1);
    expect(wholeKilometres).toEqual(
      Array.from({ length: 43 }, (_, kilometre) => kilometre)
    );

    const end = series[series.length - 1];
    expect(end.kilometre).toBeCloseTo(42.196, 5);
    expect(end.elevation).toBe(course.points[course.points.length - 1].elevation);
    expect(courseKilometres(course.points)).toBeCloseTo(42.196, 5);
    expect(kilometres[kilometres.indexOf(42) + 1]).toBeCloseTo(42.196, 5);
  });
});

describe("song start lines", () => {
  const widthOf = () => 10;

  it("skips kilometre 0 and places the others on the plot scale", () => {
    const lines = songStartLines(
      [
        { kilometre: 0, number: 1, key: "warm" },
        { kilometre: 0.6, number: 2, key: "climb" },
        { kilometre: 1.4, number: 3, key: "descent" },
      ],
      4,
      400,
      widthOf
    );

    expect(lines).toEqual([
      { x: 60, keys: ["climb"], label: "2" },
      { x: 140, keys: ["descent"], label: "3" },
    ]);
  });

  it("draws one line and no label when two starts share a pixel", () => {
    const lines = songStartLines(
      [
        { kilometre: 10.2, number: 2, key: "a" },
        { kilometre: 10.4, number: 3, key: "b" },
        { kilometre: 30, number: 4, key: "c" },
      ],
      100,
      100,
      () => 4
    );

    expect(lines).toEqual([
      { x: 10.2, keys: ["a", "b"], label: null },
      { x: 30, keys: ["c"], label: "4" },
    ]);
  });

  it("drops a label when either neighbour is closer than the label width plus 6px", () => {
    const crowded = songStartLines(
      [
        { kilometre: 100, number: 2, key: "a" },
        { kilometre: 110, number: 3, key: "b" },
      ],
      1000,
      1000,
      widthOf
    );
    expect(crowded.map((line) => line.label)).toEqual([null, null]);
    expect(crowded.map((line) => line.x)).toEqual([100, 110]);

    const clear = songStartLines(
      [
        { kilometre: 100, number: 2, key: "a" },
        { kilometre: 116, number: 3, key: "b" },
      ],
      1000,
      1000,
      widthOf
    );
    expect(clear.map((line) => line.label)).toEqual(["2", "3"]);

    const previousTight = songStartLines(
      [
        { kilometre: 100, number: 2, key: "a" },
        { kilometre: 110, number: 3, key: "b" },
        { kilometre: 300, number: 4, key: "c" },
      ],
      1000,
      1000,
      widthOf
    );
    expect(previousTight.map((line) => line.label)).toEqual([null, null, "4"]);
  });

  it("skips a start past the end of the course and keeps one on the right edge", () => {
    const lines = songStartLines(
      [
        { kilometre: 0.6, number: 2, key: "inside" },
        { kilometre: 4, number: 3, key: "end" },
        { kilometre: 4.2, number: 4, key: "past" },
      ],
      4,
      400,
      widthOf
    );

    expect(lines).toEqual([
      { x: 60, keys: ["inside"], label: "2" },
      { x: 400, keys: ["end"], label: "3" },
    ]);
  });

  it("returns no lines when the plot has no width", () => {
    expect(
      songStartLines([{ kilometre: 1, number: 2, key: "a" }], 4, 0, widthOf)
    ).toEqual([]);
  });

  it("maps a plot x back to kilometres and finds the song band", () => {
    expect(kilometreAtPlotX(0, 4, 400)).toBe(0);
    expect(kilometreAtPlotX(100, 4, 400)).toBe(1);
    expect(kilometreAtPlotX(50, 4, 0)).toBe(0);

    const songs = [
      { key: "a", lapFrom: 0, lapTo: 0.6 },
      { key: "b", lapFrom: 0.6, lapTo: 1.4 },
      { key: "c", lapFrom: 1.4, lapTo: 1.7 },
    ];
    expect(songAtKilometre(songs, 0)?.key).toBe("a");
    expect(songAtKilometre(songs, 0.6)?.key).toBe("a");
    expect(songAtKilometre(songs, 1)?.key).toBe("b");
    expect(songAtKilometre(songs, 1.4)?.key).toBe("b");
    expect(songAtKilometre(songs, 1.7)?.key).toBe("c");
    expect(songAtKilometre(songs, 2)).toBeUndefined();
  });
});
