// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";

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

async function mount() {
  window.location.href = "http://127.0.0.1:5173/?fixtures=1";
  window.localStorage.clear();
  window.sessionStorage.clear();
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

function reverseSwitch(): HTMLElement | null {
  const found = document.querySelector(
    '[role="switch"][aria-label="Reverse course"]'
  );
  return found instanceof HTMLElement ? found : null;
}

function heading(): HTMLElement {
  const found = document.querySelector(".ant-layout-header h1");
  if (!(found instanceof HTMLElement)) throw new Error("missing heading");
  return found;
}

const KILOMETRE_NORTH = 0.008993203637;
const START_LAT = 51.5;
const START_LON = -0.12;

function climbFromStartGpx(): string {
  const point = (step: number, ele: number) =>
    `<trkpt lat="${START_LAT + step * KILOMETRE_NORTH}" lon="${START_LON}"><ele>${ele}</ele></trkpt>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="runifly-fixtures" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Start Climb</name>
    <trkseg>
      ${point(0, 30)}
      ${point(1, 180)}
      ${point(2, 180)}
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

function songKmText(name: string): string {
  const row = [...document.querySelectorAll("tr")].find((candidate) =>
    candidate.textContent?.includes(name)
  );
  if (!(row instanceof HTMLTableRowElement)) {
    throw new Error(`missing song ${name}`);
  }
  const cells = [...row.querySelectorAll("td")].map((cell) =>
    (cell.textContent ?? "").replace(/\s+/g, " ").trim()
  );
  return cells.find((cell) => /^\d+(\.\d+)? - \d+(\.\d+)?/.test(cell)) ?? "";
}

function chartPath(): string {
  const pathNode = document.querySelector(
    '.course-viewer svg.elevation-plot path[stroke-width="2"]'
  );
  return pathNode?.getAttribute("d") ?? "";
}

describe("reverse course control", () => {
  afterEach(async () => {
    await unmount();
  });

  it("hides Reverse course on the generated starter course", async () => {
    await mount();

    expect(reverseSwitch()).toBeNull();
    expect(document.body.textContent).not.toContain("Reverse course");
    expect(document.body.textContent).toContain("Adjust for hills");
  });

  it("shows Reverse course off after a GPX file is loaded", async () => {
    await mount();
    await loadFixtureClimb();

    const toggle = reverseSwitch();
    if (!(toggle instanceof HTMLElement)) throw new Error("missing reverse switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(document.body.textContent).toContain("Reverse course");
    const row = toggle.parentElement?.parentElement;
    if (!(row instanceof HTMLElement)) throw new Error("missing course options");
    expect(row.style.display).toBe("flex");
    expect(row.style.alignItems).toBe("center");
    expect(row.style.gap).toBe("16px");
    expect(row.style.flexWrap).toBe("wrap");
    expect(toggle.parentElement?.style.gap).toBe("8px");
  });

  it("toggles the elevation chart and hill-adjusted song kilometres", async () => {
    await mount();
    await chooseFixturePlaylist();
    await loadGpx(climbFromStartGpx(), "start-climb.gpx");
    await waitFor("timed songs", () => songKmText("The Climb").includes(" - "));

    const hill = document.querySelector(
      '[role="switch"][aria-label="Adjust for hills"]'
    );
    if (!(hill instanceof HTMLElement)) throw new Error("missing hill switch");
    if (hill.getAttribute("aria-checked") !== "true") await click(hill);

    const originalPath = chartPath();
    const originalKm = songKmText("The Climb");
    expect(originalPath.length).toBeGreaterThan(0);
    expect(originalKm.length).toBeGreaterThan(0);

    const toggle = reverseSwitch();
    if (!(toggle instanceof HTMLElement)) throw new Error("missing reverse switch");
    await click(toggle);
    await waitFor(
      "reversed chart",
      () => chartPath() !== originalPath && chartPath().length > 0
    );
    await waitFor(
      "reversed song kilometres",
      () => songKmText("The Climb") !== originalKm
    );

    expect(toggle.getAttribute("aria-checked")).toBe("true");

    await click(toggle);
    await waitFor("restored chart", () => chartPath() === originalPath);
    await waitFor(
      "restored song kilometres",
      () => songKmText("The Climb") === originalKm
    );
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("resets Reverse course when a new GPX file is loaded", async () => {
    await mount();
    await loadFixtureClimb();
    const toggle = reverseSwitch();
    if (!(toggle instanceof HTMLElement)) throw new Error("missing reverse switch");
    await click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    await loadGpx(climbFromStartGpx(), "start-climb.gpx");
    await waitFor(
      "new course heading",
      () => heading().textContent?.includes("Start Climb") ?? false
    );

    const next = reverseSwitch();
    if (!(next instanceof HTMLElement)) throw new Error("missing reverse switch");
    expect(next.getAttribute("aria-checked")).toBe("false");
  });

  it("hides Reverse course and clears the toggle after reset", async () => {
    await mount();
    await loadFixtureClimb();
    const toggle = reverseSwitch();
    if (!(toggle instanceof HTMLElement)) throw new Error("missing reverse switch");
    await click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    const reset = document.querySelector('button[title="Reset"]');
    if (!(reset instanceof HTMLElement)) throw new Error("missing reset");
    await click(reset);
    await waitFor("starter course", () => reverseSwitch() === null);

    expect(document.body.textContent).not.toContain("Reverse course");

    await loadFixtureClimb();
    const again = reverseSwitch();
    if (!(again instanceof HTMLElement)) throw new Error("missing reverse switch");
    expect(again.getAttribute("aria-checked")).toBe("false");
  });
});
