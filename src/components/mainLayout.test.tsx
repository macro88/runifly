// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import { describeRunHeading, documentTitleForRun, formatRunTitle } from "../runTitle";

const HILL_HINT =
  "Climbs add time, so later songs stay on the map. Descents keep your flat pace.";
const COST_HINT =
  "Default 6 (about Naismith). Raise it if you hike the hills; set 0 for flat timing.";
const CROSSFADE_HINT =
  "Open Spotify → Settings → Playback → Crossfade. Enter the same number here (0 if crossfade is off).";

function installBrowserShims() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    }),
  });
  if (!("ResizeObserver" in window)) {
    class ResizeObserverShim {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, "ResizeObserver", {
      writable: true,
      configurable: true,
      value: ResizeObserverShim,
    });
  }
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = () => {};
  }
}

installBrowserShims();

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function header(): HTMLElement {
  const found = document.querySelector(".ant-layout-header");
  if (!(found instanceof HTMLElement)) throw new Error("missing header");
  return found;
}

function heading(): HTMLElement {
  const found = header().querySelector("h1");
  if (!(found instanceof HTMLElement)) throw new Error("missing heading");
  return found;
}

function hills(): HTMLElement {
  const found = document.querySelector('[aria-label="Hills"]');
  if (!(found instanceof HTMLElement)) throw new Error("missing hills");
  return found;
}

function buttonMatching(pattern: RegExp): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((button) =>
    pattern.test(button.textContent ?? "") ||
    pattern.test(button.getAttribute("aria-label") ?? "")
  );
  if (!(found instanceof HTMLButtonElement)) {
    throw new Error(`missing button ${pattern}`);
  }
  return found;
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

async function waitFor(label: string, ready: () => boolean) {
  const started = Date.now();
  while (Date.now() - started < 2000) {
    if (ready()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function mount(href: string) {
  window.location.href = href;
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.title = "";
  const { default: App } = await import("../App.tsx");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<App />);
  });
}

async function unmount() {
  const current = root;
  root = null;
  if (current) {
    await act(async () => {
      current.unmount();
    });
  }
  container?.remove();
  container = null;
}

async function chooseFixturePlaylist() {
  const row = [...document.querySelectorAll("tr")].find((candidate) =>
    candidate.textContent?.includes("Fixture Songs")
  );
  if (!(row instanceof HTMLElement)) throw new Error("missing Fixture Songs");
  await click(row);
  await waitFor(
    "playlist title",
    () => heading().textContent?.includes("Fixture Songs") ?? false
  );
}

function twoPointGpx(name: string | null): string {
  const nameElement = name === null ? "" : `<name>${name}</name>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="runifly-fixtures" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    ${nameElement}
    <trkseg>
      <trkpt lat="51.500000000000" lon="-0.120000000000"><ele>30</ele></trkpt>
      <trkpt lat="51.508993203637" lon="-0.120000000000"><ele>30</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;
}

async function loadGpx(xml: string, filename: string) {
  const input = document.querySelector('[aria-label="Course GPX file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("missing gpx input");
  const file = new File([xml], filename, { type: "application/gpx+xml" });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor("loaded course distance", () => {
    const distance = document.querySelector('[aria-label="Distance (km)"]');
    return (
      distance instanceof HTMLInputElement &&
      distance.value !== "" &&
      distance.value !== "42.196"
    );
  });
}

async function loadFixtureClimb() {
  const xml = fs.readFileSync(
    path.resolve("fixtures/fixture-climb.gpx"),
    "utf8"
  );
  await loadGpx(xml, "fixture-climb.gpx");
  await waitFor(
    "course heading",
    () => heading().textContent?.includes("Fixture Climb") ?? false
  );
}

function songRow(name: string): HTMLTableRowElement {
  const found = [...document.querySelectorAll("tr")].find((row) =>
    row.textContent?.includes(name)
  );
  if (!(found instanceof HTMLTableRowElement)) {
    throw new Error(`missing song ${name}`);
  }
  return found;
}

function songKmText(name: string): string {
  const cells = [...songRow(name).querySelectorAll("td")].map((cell) =>
    (cell.textContent ?? "").replace(/\s+/g, " ").trim()
  );
  return cells.find((cell) => /^\d+(\.\d+)? - \d+(\.\d+)?/.test(cell)) ?? "";
}

async function setNativeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )?.set;
  await act(async () => {
    input.focus();
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function setDistanceKm(value: string) {
  const input = document.querySelector('[aria-label="Distance (km)"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("missing distance");
  await setNativeInput(input, value);
  await waitFor(`distance ${value}`, () => input.value === value);
}

async function setCrossfadeSeconds(value: string) {
  const input = document.querySelector(
    '[aria-label="Crossfade in Spotify (seconds)"]'
  );
  if (!(input instanceof HTMLInputElement)) throw new Error("missing crossfade");
  await setNativeInput(input, value);
  await waitFor(`crossfade ${value}`, () => input.value === value);
  await act(async () => {
    input.blur();
  });
  await waitFor(
    `stored crossfade ${value}`,
    () =>
      window.localStorage.getItem("runifly-spotify-crossfade-seconds") === value
  );
}

function finishBorder(row: HTMLTableRowElement): string {
  const cell = row.querySelector("td");
  if (!(cell instanceof HTMLTableCellElement)) throw new Error("missing cell");
  return cell.style.borderBottom;
}

function rowLooksDimmed(row: HTMLTableRowElement): boolean {
  if (row.style.opacity && row.style.opacity !== "1") return true;
  return [...row.querySelectorAll("td, img, .ant-avatar")].some((node) => {
    if (!(node instanceof HTMLElement)) return false;
    return node.style.opacity !== "" && node.style.opacity !== "1";
  });
}

describe("formatRunTitle", () => {
  it("joins a course and a playlist, and falls back when either is missing", () => {
    expect(formatRunTitle("Shanghai Marathon", "Mara Run Playlist")).toBe(
      "Shanghai Marathon - Mara Run Playlist"
    );
    expect(formatRunTitle("Shanghai Marathon", null)).toBe("Shanghai Marathon");
    expect(formatRunTitle(null, "Mara Run Playlist")).toBe("Mara Run Playlist");
    expect(formatRunTitle(null, null)).toBe("Runifly");
    expect(formatRunTitle("  ", "  ")).toBe("Runifly");
    expect(documentTitleForRun("Runifly")).toBe("Runifly");
    expect(documentTitleForRun("Shanghai Marathon - Mara Run Playlist")).toBe(
      "Shanghai Marathon - Mara Run Playlist · Runifly"
    );
  });

  it("keeps a loaded course that is named fake, and a blank name editable", () => {
    const namedFake = describeRunHeading({
      courseFromFile: true,
      courseName: "fake",
      playlistKey: "playlist",
      playlistName: "Mara Run Playlist",
    });
    expect(namedFake.runTitle).toBe("fake - Mara Run Playlist");
    expect(namedFake.heading).toBe("fake");
    expect(namedFake.playlistSuffix).toBe("Mara Run Playlist");
    expect(namedFake.editable).toBe(true);

    const unnamed = describeRunHeading({
      courseFromFile: true,
      courseName: "  ",
      playlistKey: "playlist",
      playlistName: "Mara Run Playlist",
    });
    expect(unnamed.runTitle).toBe("Mara Run Playlist");
    expect(unnamed.heading).toBe("");
    expect(unnamed.playlistSuffix).toBe("Mara Run Playlist");
    expect(unnamed.editable).toBe(true);
    expect(unnamed.editFromIcon).toBe(true);
    expect(unnamed.editText).toBe("");

    const unnamedAlone = describeRunHeading({
      courseFromFile: true,
      courseName: "",
      playlistKey: undefined,
      playlistName: undefined,
    });
    expect(unnamedAlone.runTitle).toBe("Runifly");
    expect(unnamedAlone.heading).toBe("");
    expect(unnamedAlone.showBrand).toBe(true);
    expect(unnamedAlone.editText).toBe("");
    expect(unnamedAlone.editable).toBe(true);
  });
});

describe("main screen layout", () => {
  afterEach(async () => {
    await unmount();
  });

  it("names the header from the loaded course and playlist", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");

    expect(heading().textContent).toContain("Runifly");
    expect(document.title).toBe("Runifly");
    expect(header().textContent).toContain("Fixtures");

    await chooseFixturePlaylist();
    expect(heading().textContent).toContain("Fixture Songs");
    expect(header().textContent).toContain("Runifly");
    expect(document.title).toBe("Fixture Songs · Runifly");

    await loadFixtureClimb();
    expect(heading().textContent).toContain("Fixture Climb");
    expect(header().textContent).toContain("Fixture Climb - Fixture Songs");
    expect(document.title).toBe("Fixture Climb - Fixture Songs · Runifly");
    expect(heading().style.flex).toBe("1 1 auto");
    expect(heading().style.minWidth).toBe("0");
    expect(heading().style.textOverflow).toBe("ellipsis");
    const suffix = heading().nextElementSibling;
    expect(suffix?.textContent).toContain("Fixture Songs");
    expect((suffix as HTMLElement).style.flex).toBe("0 1 auto");
    expect((suffix as HTMLElement).style.maxWidth).toBe("50%");
  });

  it("shows the brand when an unnamed course is loaded on its own", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await loadGpx(twoPointGpx(null), "unnamed.gpx");

    expect(document.title).toBe("Runifly");
    expect(header().textContent).toContain("Runifly");
    expect(heading().querySelector("button")).toBeInstanceOf(HTMLButtonElement);
    expect(heading().textContent?.trim()).toBe("");
  });

  it("keeps the playlist in the header when the GPX has no track name", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await chooseFixturePlaylist();

    await loadGpx(twoPointGpx(null), "unnamed.gpx");

    expect(header().textContent).toContain("Fixture Songs");
    expect(document.title).toBe("Fixture Songs · Runifly");
    expect(heading().querySelector("button")).toBeInstanceOf(HTMLButtonElement);
  });

  it("treats a GPX named fake as a loaded course", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await chooseFixturePlaylist();
    await loadGpx(twoPointGpx("fake"), "fake-name.gpx");

    expect(heading().textContent).toContain("fake");
    expect(header().textContent).toContain("fake - Fixture Songs");
    expect(document.title).toBe("fake - Fixture Songs · Runifly");
  });

  it("keeps the playlist warning on one line until it is opened", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await chooseFixturePlaylist();

    await waitFor(
      "shortfall summary",
      () =>
        [...document.querySelectorAll("button")].some((button) =>
          /min short/.test(button.textContent ?? "")
        )
    );
    const summary = buttonMatching(/min short/);
    expect(summary.parentElement?.style.flexWrap).toBe("nowrap");
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    expect(summary.textContent).toMatch(/~\d+ min short/);
    expect(document.body.textContent).not.toContain(CROSSFADE_HINT);
    expect(document.body.textContent).not.toContain("Before you run");

    const crossfade = document.querySelector(
      '[aria-label="Crossfade in Spotify (seconds)"]'
    );
    if (!(crossfade instanceof HTMLElement)) throw new Error("missing crossfade");
    expect(crossfade.getAttribute("aria-invalid")).toBe("true");
    expect(document.body.textContent).toContain("Required");

    await click(summary);
    expect(summary.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.textContent).toContain(CROSSFADE_HINT);
    expect(document.body.textContent).toContain("Before you run");
    expect(document.body.textContent).toContain(
      "This playlist is about"
    );

    await click(summary);
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    expect(document.body.textContent).not.toContain(CROSSFADE_HINT);
    expect(document.body.textContent).toContain("Required");
    expect(
      document.querySelector('[aria-label="Crossfade in Spotify (seconds)"]')
    ).not.toBeNull();
  });

  it("does not put hill notes in the row when adjust for hills is turned on", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");

    expect(hills().textContent).toContain("Adjust for hills");
    expect(document.body.textContent).not.toContain(HILL_HINT);
    expect(
      document.querySelector('[aria-label="Climb cost (seconds per metre)"]')
    ).toBeNull();

    const hill = document.querySelector('[role="switch"][aria-label="Adjust for hills"]');
    if (!(hill instanceof HTMLElement)) throw new Error("missing hill switch");
    await click(hill);

    expect(
      document.querySelector('[aria-label="Climb cost (seconds per metre)"]')
    ).not.toBeNull();
    const hillRow = hills().firstElementChild;
    if (!(hillRow instanceof HTMLElement)) throw new Error("missing hill row");
    expect(hillRow.textContent).not.toContain(HILL_HINT);
    expect(hillRow.textContent).not.toContain(COST_HINT);
    expect(document.body.textContent).not.toContain(HILL_HINT);

    await click(buttonMatching(/^Hill timing notes$/));
    await waitFor("hill notes", () => document.body.textContent?.includes(HILL_HINT) ?? false);
    expect(document.body.textContent).toContain(COST_HINT);
    expect(hillRow.textContent).not.toContain(HILL_HINT);
    expect(hillRow.textContent).not.toContain(COST_HINT);
  });

  it("marks the finish song and later spare songs in the KM column", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await chooseFixturePlaylist();
    await waitFor("timed songs", () => songKmText("Warm Up").includes(" - "));

    expect(document.body.textContent).not.toContain("Finish");
    expect(document.body.textContent).not.toContain("After finish");

    await setDistanceKm("1.2");
    await waitFor("finish marker", () =>
      songRow("The Climb").textContent?.includes("Finish") ?? false
    );

    expect(songKmText("The Climb")).toContain("Finish");
    expect(songRow("The Climb").textContent).toContain("Finish");
    expect(songRow("Easy Descent").textContent).toContain("After finish");
    expect(songRow("Warm Up").textContent).not.toContain("Finish");
    expect(songRow("Warm Up").textContent).not.toContain("After finish");
    expect(songRow("The Climb").querySelector(".ant-tag")?.textContent).toBe(
      "Finish"
    );
    expect(songRow("Easy Descent").querySelector(".ant-tag")).toBeNull();
    expect(finishBorder(songRow("The Climb"))).toMatch(/^2px solid /);
    expect(finishBorder(songRow("Easy Descent"))).toBe("");
    expect(rowLooksDimmed(songRow("The Climb"))).toBe(false);
    expect(rowLooksDimmed(songRow("Easy Descent"))).toBe(false);
    expect(songRow("Easy Descent").style.opacity === "" || songRow("Easy Descent").style.opacity === "1").toBe(true);

    const kmStack = songRow("The Climb").querySelector("td:nth-child(6) div");
    if (!(kmStack instanceof HTMLElement)) throw new Error("missing KM stack");
    expect(kmStack.style.display).toBe("flex");
    expect(kmStack.style.flexDirection).toBe("column");
    expect(kmStack.style.alignItems).toBe("flex-start");
    expect(kmStack.style.gap).toBe("2px");
  });

  it("keeps the finish border off when no spare song follows", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await chooseFixturePlaylist();
    await setDistanceKm("1.4");
    await waitFor("finish without spare", () =>
      songRow("Easy Descent").textContent?.includes("Finish") ?? false
    );

    expect(songRow("The Climb").textContent).not.toContain("Finish");
    expect(document.body.textContent).not.toContain("After finish");
    expect(finishBorder(songRow("Easy Descent"))).toBe("");
  });

  it("shows neither marker when the playlist is short of the course", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await chooseFixturePlaylist();
    await loadFixtureClimb();
    await waitFor("short playlist rows", () =>
      songKmText("Easy Descent").includes(" - ")
    );

    expect(document.body.textContent).not.toContain("Finish");
    expect(document.body.textContent).not.toContain("After finish");
    expect(finishBorder(songRow("Easy Descent"))).toBe("");
  });

  it("moves the Finish marker when crossfade shifts the kilometres", async () => {
    await mount("http://127.0.0.1:5173/?fixtures=1");
    await chooseFixturePlaylist();
    await setDistanceKm("1.27");
    await waitFor("finish before crossfade", () =>
      songRow("The Climb").textContent?.includes("Finish") ?? false
    );
    expect(songRow("Easy Descent").textContent).toContain("After finish");

    await setCrossfadeSeconds("12");
    await waitFor("finish after crossfade", () =>
      songRow("Easy Descent").textContent?.includes("Finish") ?? false
    );
    expect(songRow("The Climb").textContent).not.toContain("Finish");
    expect(document.body.textContent).not.toContain("After finish");
  });
});
