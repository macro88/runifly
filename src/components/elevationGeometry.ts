type DistancePoint = {
  totalDistance: number;
  elevation: number;
};

export type ElevationSample = {
  kilometre: number;
  elevation: number;
};

export function courseKilometres(points: { totalDistance: number }[]): number {
  const last = points[points.length - 1];
  if (!last) return 0;
  return last.totalDistance / 1000;
}

export function elevationSamples(points: DistancePoint[]): ElevationSample[] {
  return points.map((point) => ({
    kilometre: point.totalDistance / 1000,
    elevation: point.elevation,
  }));
}

export function wholeKilometreTicks(routeKilometres: number): number[] {
  const last = Math.floor(routeKilometres);
  if (!(last > 0)) return [0];
  const step = Math.max(1, Math.ceil(last / 50));
  const ticks: number[] = [];
  for (let kilometre = 0; kilometre <= last; kilometre += step) {
    ticks.push(kilometre);
  }
  return ticks;
}

// Linear map from kilometres onto the plot width. A 0.6 km remainder on a
// 1.6 km route is 0.6/1.6 of the width.
export function kilometreX(
  kilometre: number,
  routeKilometres: number,
  width: number
): number {
  if (!(routeKilometres > 0)) return 0;
  return (kilometre / routeKilometres) * width;
}

export function kilometreAtPlotX(
  plotX: number,
  routeKilometres: number,
  width: number
): number {
  if (!(width > 0)) return 0;
  return (plotX / width) * routeKilometres;
}

export function songAtKilometre<T extends { lapFrom: number; lapTo: number }>(
  songs: T[],
  kilometre: number
): T | undefined {
  return songs.find(
    (song) => song.lapFrom <= kilometre && kilometre <= song.lapTo
  );
}

export type SongStartInput = {
  kilometre: number;
  number: number;
  key: string;
};

export type SongStartLine = {
  x: number;
  keys: string[];
  label: string | null;
};

const labelClearancePx = 6;

// One line per pixel column. Kilometre 0 is not a start mark, and neither is a
// start past the end of the course. A label is kept only when both neighbouring
// marks leave room for that label plus 6px.
export function songStartLines(
  starts: SongStartInput[],
  routeKilometres: number,
  width: number,
  labelWidth: (label: string) => number
): SongStartLine[] {
  if (!(routeKilometres > 0) || !(width > 0)) return [];

  const groups = new Map<number, { x: number; keys: string[]; number: number }>();
  for (const start of starts) {
    if (!(start.kilometre > 0) || start.kilometre > routeKilometres) continue;
    const x = kilometreX(start.kilometre, routeKilometres, width);
    if (!Number.isFinite(x)) continue;
    const pixel = Math.round(x);
    const existing = groups.get(pixel);
    if (existing) {
      existing.keys.push(start.key);
      continue;
    }
    groups.set(pixel, { x, keys: [start.key], number: start.number });
  }

  const lines = [...groups.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([, group]) => ({
      x: group.x,
      keys: group.keys,
      label: group.keys.length === 1 ? String(group.number) : null,
    }));

  return lines.map((line, index) => {
    if (line.label === null) return line;
    const room = labelWidth(line.label) + labelClearancePx;
    const previous =
      index > 0 ? line.x - lines[index - 1].x : Number.POSITIVE_INFINITY;
    const next =
      index < lines.length - 1
        ? lines[index + 1].x - line.x
        : Number.POSITIVE_INFINITY;
    if (previous >= room && next >= room) return line;
    return { ...line, label: null };
  });
}
