// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import { JUMP_FADE_MS, JUMP_HOLD_MS } from "./songJumpHighlight";

const CHART_WIDTH = 640;
const CHART_HEIGHT = 176;
const PLOT_LEFT = 10;
const ROUTE_KM = 4;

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
}

installBrowserShims();

function installAppCss() {
  if (document.getElementById("runifly-app-css")) return;
  const style = document.createElement("style");
  style.id = "runifly-app-css";
  style.textContent = fs.readFileSync(path.resolve("src/App.css"), "utf8");
  document.head.appendChild(style);
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const scrollCalls: Array<{
  key: string | null;
  options: boolean | ScrollIntoViewOptions | undefined;
}> = [];

HTMLElement.prototype.scrollIntoView = function (
  options?: boolean | ScrollIntoViewOptions
) {
  scrollCalls.push({
    key: this.getAttribute("data-row-key"),
    options,
  });
};

const originalRect = Element.prototype.getBoundingClientRect;
Element.prototype.getBoundingClientRect = function () {
  if (
    this instanceof SVGSVGElement ||
    (this instanceof HTMLElement &&
      this.classList.contains("elevation-chart"))
  ) {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: CHART_WIDTH,
      bottom: CHART_HEIGHT,
      width: CHART_WIDTH,
      height: CHART_HEIGHT,
      toJSON() {
        return {};
      },
    } as DOMRect;
  }
  return originalRect.call(this);
};

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

async function waitFor(label: string, ready: () => boolean, timeout = 2500) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (ready()) return;
    await act(async () => {
      if (vi.isFakeTimers()) {
        await Promise.resolve();
      } else {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    });
  }
  throw new Error(`timed out waiting for ${label}`);
}

function startFakeTimers() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

async function advanceTimers(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function mount() {
  window.location.href = "http://127.0.0.1:5173/?fixtures=1";
  window.localStorage.clear();
  window.sessionStorage.clear();
  scrollCalls.length = 0;
  installAppCss();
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

function heading(): HTMLElement {
  const found = document.querySelector(".ant-layout-header h1");
  if (!(found instanceof HTMLElement)) throw new Error("missing heading");
  return found;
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

async function loadTimedFixtureCourse() {
  await chooseFixturePlaylist();
  const xml = fs.readFileSync(
    path.resolve("fixtures/fixture-climb.gpx"),
    "utf8"
  );
  await loadGpx(xml, "fixture-climb.gpx");
  await waitFor("timed songs", () => songKmText("The Climb").includes(" - "));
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

function chartRegion(): HTMLElement {
  const found = document.querySelector(
    '[aria-label="Elevation chart song bands"]'
  );
  if (!(found instanceof HTMLElement)) throw new Error("missing chart region");
  return found;
}

function chartSvg(): SVGSVGElement {
  const found = document.querySelector(".course-viewer svg.elevation-plot");
  if (!(found instanceof SVGSVGElement)) throw new Error("missing chart svg");
  return found;
}

function songBandMidKm(name: string): number {
  const match = /^(\d+(?:\.\d+)?) - (\d+(?:\.\d+)?)/.exec(songKmText(name));
  if (!match) throw new Error(`missing km band for ${name}`);
  return (Number(match[1]) + Number(match[2])) / 2;
}

function clientXForKm(km: number): number {
  const plotWidth = CHART_WIDTH - PLOT_LEFT;
  return PLOT_LEFT + (km / ROUTE_KM) * plotWidth;
}

async function pointerOnChart(type: string, km: number) {
  const svg = chartSvg();
  await act(async () => {
    svg.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        clientX: clientXForKm(km),
        clientY: CHART_HEIGHT / 2,
      })
    );
  });
}

async function pointerOnSong(type: string, name: string) {
  await pointerOnChart(type, songBandMidKm(name));
}

async function pressChart(key: string) {
  const chart = chartRegion();
  await act(async () => {
    chart.focus();
    chart.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    );
  });
}

function liveText(): string {
  return (
    document.querySelector('[aria-live="polite"]')?.textContent?.trim() ?? ""
  );
}

function cellTransition(name: string, first = false): string {
  const cell = first
    ? songRow(name).querySelector("td:first-child")
    : songRow(name).querySelector("td:nth-child(2)");
  if (!(cell instanceof HTMLTableCellElement)) {
    throw new Error(`missing cell for ${name}`);
  }
  return window.getComputedStyle(cell).transition;
}

function stylesheetText(): string {
  const linked = [...document.querySelectorAll("style")]
    .map((style) => style.textContent ?? "")
    .join("\n");
  const file = fs.readFileSync(path.resolve("src/App.css"), "utf8");
  return `${linked}\n${file}`;
}

function calloutText(): string {
  return (
    document.querySelector(".hoveredCallout")?.textContent ?? ""
  ).replace(/\s+/g, " ").trim();
}

function loadGpxButton(): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((button) =>
    (button.textContent ?? "").includes("Load GPX")
  );
  if (!(found instanceof HTMLButtonElement)) {
    throw new Error("missing Load GPX");
  }
  return found;
}

function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: matches && query.includes("prefers-reduced-motion"),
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
}

describe("chart click jump", () => {
  afterEach(async () => {
    vi.useRealTimers();
    setReducedMotion(false);
    await unmount();
  });

  it("loads a GPX from the Load GPX button and from a drop on the chart card", async () => {
    await mount();
    const input = document.querySelector('[aria-label="Course GPX file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("missing gpx input");
    const picker = vi.spyOn(input, "click");

    await click(loadGpxButton());
    expect(picker).toHaveBeenCalledTimes(1);

    const viewer = document.querySelector(".course-viewer");
    if (!(viewer instanceof HTMLElement)) throw new Error("missing course viewer");
    await act(async () => {
      viewer.dispatchEvent(new Event("dragenter", { bubbles: true }));
    });
    expect(viewer.classList.contains("dragging")).toBe(true);
    expect(viewer.style.border).toContain("dashed");

    const xml = fs.readFileSync(
      path.resolve("fixtures/fixture-climb.gpx"),
      "utf8"
    );
    const file = new File([xml], "fixture-climb.gpx", {
      type: "application/gpx+xml",
    });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: transfer });
    await act(async () => {
      viewer.dispatchEvent(drop);
    });
    await waitFor(
      "dropped course heading",
      () => heading().textContent?.includes("Fixture Climb") ?? false
    );
    expect(viewer.classList.contains("dragging")).toBe(false);
  });

  it("jumps to the hovered song band without opening the file picker", async () => {
    await mount();
    await loadTimedFixtureCourse();

    const input = document.querySelector('[aria-label="Course GPX file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("missing gpx input");
    const picker = vi.spyOn(input, "click");

    await pointerOnSong("mousemove", "The Climb");
    await waitFor("climb hover", () => calloutText().includes("The Climb"));
    expect(chartRegion().style.cursor).toBe("pointer");

    await pointerOnSong("click", "The Climb");
    await waitFor("climb highlight", () =>
      songRow("The Climb").classList.contains("song-jump-highlight")
    );

    expect(picker).not.toHaveBeenCalled();
    expect(songRow("Warm Up").classList.contains("song-jump-highlight")).toBe(
      false
    );
    expect(scrollCalls.some((call) => call.key === "fixture-climb")).toBe(true);
    expect(
      scrollCalls.find((call) => call.key === "fixture-climb")?.options
    ).toEqual({ block: "center", behavior: "smooth" });
    expect(liveText()).toBe("Jumped to song 2, The Climb");
  });

  it("steps songs from the keyboard and jumps without leaving the chart", async () => {
    await mount();
    await loadTimedFixtureCourse();

    const chart = chartRegion();
    expect(chart.tabIndex).toBe(0);
    expect(chart.tagName).toBe("SECTION");
    expect(chart.getAttribute("aria-label")).toBe(
      "Elevation chart song bands"
    );

    await pressChart("ArrowRight");
    await waitFor("first song hover", () => calloutText().includes("Warm Up"));
    await pressChart("ArrowRight");
    await waitFor("second song hover", () => calloutText().includes("The Climb"));
    await pressChart("ArrowLeft");
    await waitFor("back to first song", () => calloutText().includes("Warm Up"));
    await pressChart("End");
    await waitFor("last song hover", () =>
      calloutText().includes("Easy Descent")
    );
    await pressChart("Home");
    await waitFor("home song hover", () => calloutText().includes("Warm Up"));

    await pressChart("Enter");
    await waitFor("enter jump", () =>
      songRow("Warm Up").classList.contains("song-jump-highlight")
    );
    expect(liveText()).toBe("Jumped to song 1, Warm Up");
    expect(document.activeElement).toBe(chart);

    await pressChart("ArrowRight");
    await waitFor("climb after enter", () =>
      calloutText().includes("The Climb")
    );
    await pressChart(" ");
    await waitFor("space jump", () =>
      songRow("The Climb").classList.contains("song-jump-highlight")
    );
    expect(liveText()).toBe("Jumped to song 2, The Climb");
    expect(document.activeElement).toBe(chart);
  });

  it("holds the highlight, fades it out, and restarts on a repeat jump", async () => {
    await mount();
    await loadTimedFixtureCourse();

    startFakeTimers();
    await pointerOnSong("click", "The Climb");
    await waitFor("highlight on", () =>
      songRow("The Climb").classList.contains("song-jump-highlight")
    );
    expect(songRow("The Climb").classList.contains("song-jump-fade")).toBe(
      false
    );
    expect(cellTransition("The Climb")).toBe("none");
    expect(cellTransition("The Climb", true)).toBe("none");

    await advanceTimers(JUMP_HOLD_MS - 1);
    expect(songRow("The Climb").classList.contains("song-jump-highlight")).toBe(
      true
    );
    expect(songRow("The Climb").classList.contains("song-jump-fade")).toBe(
      false
    );

    await advanceTimers(1);
    expect(songRow("The Climb").classList.contains("song-jump-fade")).toBe(
      true
    );
    expect(cellTransition("The Climb")).toMatch(/0\.32s|320ms/);
    expect(cellTransition("The Climb")).toContain(
      "cubic-bezier(0.23, 1, 0.32, 1)"
    );
    expect(cellTransition("The Climb", true)).toMatch(/0\.32s|320ms/);
    expect(cellTransition("The Climb", true)).toContain("box-shadow");

    await pointerOnSong("click", "The Climb");
    await waitFor("repeat jump", () => {
      const row = songRow("The Climb");
      return (
        row.classList.contains("song-jump-highlight") &&
        !row.classList.contains("song-jump-fade")
      );
    });
    expect(
      scrollCalls.filter((call) => call.key === "fixture-climb").length
    ).toBeGreaterThan(1);

    await pointerOnSong("click", "Warm Up");
    await waitFor("jump to warm up", () =>
      songRow("Warm Up").classList.contains("song-jump-highlight")
    );
    expect(songRow("The Climb").classList.contains("song-jump-highlight")).toBe(
      false
    );
    expect(cellTransition("The Climb")).toBe("none");
    expect(cellTransition("The Climb", true)).toBe("none");

    await advanceTimers(JUMP_HOLD_MS);
    expect(songRow("Warm Up").classList.contains("song-jump-fade")).toBe(true);
    await advanceTimers(JUMP_FADE_MS);
    expect(songRow("Warm Up").classList.contains("song-jump-highlight")).toBe(
      false
    );
    expect(cellTransition("Warm Up")).toBe("none");
    expect(cellTransition("Warm Up", true)).toBe("none");
  }, 15000);

  it("uses instant scroll and a 0ms clear when reduced motion is preferred", async () => {
    setReducedMotion(true);
    await mount();
    await loadTimedFixtureCourse();
    startFakeTimers();

    await pointerOnSong("click", "The Climb");
    await waitFor("reduced highlight", () =>
      songRow("The Climb").classList.contains("song-jump-highlight")
    );
    expect(
      scrollCalls.find((call) => call.key === "fixture-climb")?.options
    ).toEqual({ block: "center", behavior: "auto" });
    expect(stylesheetText()).toContain("prefers-reduced-motion: reduce");
    expect(stylesheetText()).toContain(
      ".ant-table-wrapper .ant-table-container .ant-table-tbody > tr > td"
    );
    expect(cellTransition("The Climb")).toBe("none");
    expect(cellTransition("The Climb", true)).toBe("none");

    await advanceTimers(JUMP_HOLD_MS - 1);
    expect(songRow("The Climb").classList.contains("song-jump-highlight")).toBe(
      true
    );
    await advanceTimers(1);
    expect(songRow("The Climb").classList.contains("song-jump-highlight")).toBe(
      false
    );
    expect(songRow("The Climb").classList.contains("song-jump-fade")).toBe(
      false
    );
    expect(cellTransition("The Climb")).toBe("none");
    expect(cellTransition("The Climb", true)).toBe("none");
  });

  it("clears the highlight when a row drag starts and drops timers on unmount", async () => {
    await mount();
    await loadTimedFixtureCourse();

    await pointerOnSong("click", "The Climb");
    await waitFor("highlight before drag", () =>
      songRow("The Climb").classList.contains("song-jump-highlight")
    );

    const handle = songRow("The Climb").querySelector(".anticon");
    if (!(handle instanceof HTMLElement)) {
      throw new Error("missing drag handle");
    }
    await act(async () => {
      handle.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientX: 12,
          clientY: 12,
        })
      );
    });
    await waitFor(
      "highlight cleared by drag",
      () => !songRow("The Climb").classList.contains("song-jump-highlight"),
      500
    );
    expect(cellTransition("The Climb")).toBe("none");
    expect(cellTransition("The Climb", true)).toBe("none");
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
      document.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientX: 12,
          clientY: 12,
        })
      );
    });
    await waitFor("drag finished", () =>
      songKmText("Warm Up").includes(" - ")
    );

    await pointerOnSong("click", "Warm Up");
    await waitFor("highlight before unmount", () =>
      songRow("Warm Up").classList.contains("song-jump-highlight")
    );
    const clearSpy = vi.spyOn(window, "clearTimeout");
    await unmount();
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });

  it("clears a stuck highlight when Reset drops the playlist and the same songs return", async () => {
    await mount();
    await loadTimedFixtureCourse();

    await pointerOnSong("click", "The Climb");
    await waitFor("highlight before reset", () =>
      songRow("The Climb").classList.contains("song-jump-highlight")
    );

    const reset = document.querySelector('button[title="Reset"]');
    if (!(reset instanceof HTMLElement)) throw new Error("missing reset");
    await click(reset);
    await waitFor(
      "playlist chooser after reset",
      () =>
        [...document.querySelectorAll("tr")].some((row) =>
          row.textContent?.includes("Fixture Songs")
        )
    );

    await chooseFixturePlaylist();
    await waitFor("songs after reselect", () => {
      try {
        return songRow("The Climb").textContent?.includes("The Climb") ?? false;
      } catch {
        return false;
      }
    });
    expect(songRow("The Climb").classList.contains("song-jump-highlight")).toBe(
      false
    );
    expect(songRow("Warm Up").classList.contains("song-jump-highlight")).toBe(
      false
    );
  });
});
