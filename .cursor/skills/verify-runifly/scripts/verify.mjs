#!/usr/bin/env node
/**
 * Drive Runifly the way a user does and prove song timing.
 *
 * Exit 0 prints `verify-runifly: PASS`. Anything else prints
 * `verify-runifly: FAIL` and a non-zero status. Evidence files are kept.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.."
);
const evidenceDir = path.join(
  root,
  ".cursor/skills/verify-runifly/evidence"
);
const gpxPath = path.join(root, "fixtures/fixture-climb.gpx");
const flatGpxPath = path.join(root, "fixtures/fixture-flat.gpx");
const port = Number(process.env.VERIFY_PORT || 4173);
const pageUrl = `http://127.0.0.1:${port}/?fixtures=1`;

// Hand-checked against updateTimingData at 300 seconds per kilometre.
// Song durations are 180s, 240s, and 90.5s. Race times are cumulative
// seconds. Kilometres are the rounded race-time boundary divided by 300.
// Easy Descent's 510.5s is 1.7016… km, which toFixed(2) renders as 1.7.
// The song-time and race-time strings are formatTimeFromSeconds, which
// rounds leftover seconds (90.5s and 510.5s both end in :31).
// Read before a crossfade is entered. A later step enters 12, then 0, then blank.
const songs = [
  {
    name: "Warm Up",
    song: "3:00",
    km: "0 - 0.6",
    race: "0:00 - 3:00",
  },
  {
    name: "The Climb",
    song: "4:00",
    km: "0.6 - 1.4",
    race: "3:00 - 7:00",
  },
  {
    name: "Easy Descent",
    song: "1:31",
    km: "1.4 - 1.7",
    race: "7:00 - 8:31",
  },
];

// 12 second crossfade at the same 300 seconds per kilometre.
// The Climb starts 12s earlier (168s, 2:48). Easy Descent starts 24s earlier
// (396s, 6:36) and ends at 486.5s, which formatTimeFromSeconds paints as 8:07.
const songsWithCrossfade = [
  {
    name: "Warm Up",
    song: "3:00",
    km: "0 - 0.6",
    race: "0:00 - 3:00",
  },
  {
    name: "The Climb",
    song: "4:00",
    km: "0.56 - 1.36",
    race: "2:48 - 6:48",
  },
  {
    name: "Easy Descent",
    song: "1:31",
    km: "1.32 - 1.62",
    race: "6:36 - 8:07",
  },
];

const buildEnv = {
  ...process.env,
  VITE_REDIRECT_TARGET: `http://127.0.0.1:${port}/`,
};
delete buildEnv.VITE_SPOTIFY_CLIENT_ID;

function fail(message) {
  const error = new Error(message);
  error.verifyFailure = true;
  return error;
}

function run(title, command, args, env = process.env) {
  console.log(`\nverify-runifly: ${title}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(fail(`${title} failed with exit code ${code}`));
    });
  });
}

function childrenOf(pid) {
  const children = [];
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let stat = "";
    try {
      stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch {
      continue;
    }
    const commandEnd = stat.lastIndexOf(")");
    if (commandEnd === -1) continue;
    const fields = stat.slice(commandEnd + 2).split(" ");
    if (Number(fields[1]) === pid) children.push(Number(entry));
  }
  return children;
}

function processTree(pid) {
  const seen = new Set();
  const stack = [pid];
  while (stack.length) {
    const current = stack.pop();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    for (const child of childrenOf(current)) stack.push(child);
  }
  return seen;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function listenInodes(listenPort) {
  const hexPort = listenPort.toString(16).toUpperCase().padStart(4, "0");
  const lines = fs.readFileSync("/proc/net/tcp", "utf8").split("\n").slice(1);
  const inodes = [];
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 10) continue;
    const [address, hex] = parts[1].split(":");
    // 0A is LISTEN. 0100007F is 127.0.0.1, 00000000 is 0.0.0.0.
    if (hex.toUpperCase() !== hexPort || parts[3] !== "0A") continue;
    if (address !== "0100007F" && address !== "00000000") continue;
    inodes.push(parts[9]);
  }
  return inodes;
}

function pidsHoldingInodes(inodes) {
  const wanted = new Set(inodes);
  const pids = new Set();
  if (wanted.size === 0) return pids;
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let fds;
    try {
      fds = fs.readdirSync(`/proc/${entry}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let link = "";
      try {
        link = fs.readlinkSync(`/proc/${entry}/fd/${fd}`);
      } catch {
        continue;
      }
      const match = /^socket:\[(\d+)\]$/.exec(link);
      if (match && wanted.has(match[1])) pids.add(Number(entry));
    }
  }
  return pids;
}

function listeningPids(listenPort) {
  const inodes = listenInodes(listenPort);
  const pids = pidsHoldingInodes(inodes);
  const out = `listen inodes: ${inodes.join(",") || "(none)"}`;
  return { out, pids };
}

async function stopProcessTree(pid) {
  if (!pid) return;
  const signal = (name) => {
    try {
      process.kill(-pid, name);
    } catch {
      // The process group is already gone. Fall through to the pid itself.
    }
    for (const id of [...processTree(pid)].reverse()) {
      try {
        process.kill(id, name);
      } catch {
        // Already gone.
      }
    }
  };
  signal("SIGTERM");
  const started = Date.now();
  while (Date.now() - started < 3000) {
    if (![...processTree(pid)].some(isAlive)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  signal("SIGKILL");
}

function startPreview(logPath) {
  const log = fs.openSync(logPath, "w");
  const child = spawn(
    "yarn",
    [
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: root,
      env: process.env,
      stdio: ["ignore", log, log],
      detached: true,
    }
  );
  return child;
}

async function waitForHttp(child) {
  const started = Date.now();
  let last = "no response yet";
  while (Date.now() - started < 20000) {
    if (child.exitCode !== null) {
      throw fail(
        `preview exited ${child.exitCode} before it was ready. See ${path.relative(root, path.join(evidenceDir, "preview.log"))}`
      );
    }
    try {
      const response = await fetch(pageUrl);
      if (response.status === 200) return response;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw fail(`preview was not ready within 20s (${last})`);
}

async function doctor(child) {
  console.log("\nverify-runifly: doctor");
  const response = await fetch(pageUrl);
  const body = await response.text();
  if (response.status !== 200) {
    throw fail(`doctor: expected HTTP 200, got ${response.status}`);
  }
  if (!body.includes('id="root"')) {
    throw fail("doctor: response has no #root");
  }
  const { pids, out } = listeningPids(port);
  const ours = processTree(child.pid);
  const owned = [...pids].filter((pid) => ours.has(pid));
  if (pids.size === 0 || owned.length === 0) {
    throw fail(
      `doctor: port ${port} is not owned by the preview we started\n${out}`
    );
  }
  console.log(`doctor: url ${pageUrl}`);
  console.log("doctor: http 200");
  console.log(
    `doctor: listener pid ${owned.join(",")} is in the preview process tree`
  );
}

function songRow(page, name) {
  // Sortable rows spread role="button" onto the <tr>, so getByRole("row")
  // does not see them. The <tr> is still the row a user is looking at.
  return page.locator("tr").filter({ hasText: name });
}

async function cellText(row) {
  return row.locator("td").evaluateAll((nodes) =>
    nodes.map((node) => (node.textContent || "").replace(/\s+/g, " ").trim())
  );
}

async function setPace(page, minute = "05", second = "00") {
  const expected = `${minute}:${second}`;
  const pace = page.getByRole("textbox", { name: "Pace" });
  await pace.click();
  const panel = page.locator(
    ".ant-picker-dropdown:not(.ant-picker-dropdown-hidden)"
  );
  await panel.waitFor({ state: "visible", timeout: 5000 });
  const columns = panel.locator(".ant-picker-time-panel-column");
  const count = await columns.count();
  if (count < 2) {
    throw fail(`pace picker opened ${count} columns, expected minutes and seconds`);
  }
  const minuteColumn = columns.nth(count - 2);
  const secondColumn = columns.nth(count - 1);
  await minuteColumn
    .locator(".ant-picker-time-panel-cell-inner", {
      hasText: new RegExp(`^${minute}$`),
    })
    .click();
  await secondColumn
    .locator(".ant-picker-time-panel-cell-inner", {
      hasText: new RegExp(`^${second}$`),
    })
    .click();
  await panel.locator(".ant-picker-ok button").click();
  const started = Date.now();
  let value = "";
  while (Date.now() - started < 5000) {
    value = await pace.inputValue();
    const open = await page
      .locator(".ant-picker-dropdown:not(.ant-picker-dropdown-hidden)")
      .count();
    if (value === expected && open === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (value === expected) {
    await page.keyboard.press("Escape");
    await page
      .locator(".ant-picker-dropdown:not(.ant-picker-dropdown-hidden)")
      .waitFor({ state: "hidden", timeout: 3000 })
      .catch(() => {});
    const after = await pace.inputValue();
    if (after === expected) return;
    throw fail(`pace field changed to "${after}" while closing the picker`);
  }
  throw fail(`pace field is "${value}", expected ${expected}`);
}

function coverageShot(name) {
  return path.join(evidenceDir, name);
}

const CHECKLIST_SUMMARY = "Confirm shuffle and crossfade";
const CROSSFADE_HINT =
  "Open Spotify → Settings → Playback → Crossfade. Enter the same number here (0 if crossfade is off).";
const CROSSFADE_EMPTY = "Enter your Spotify crossfade, or 0 if it is off.";

function playlistDetails(page) {
  return page.getByRole("button", {
    name: /min short|Confirm shuffle and crossfade/,
  });
}

async function openPlaylistDetails(page) {
  const toggle = playlistDetails(page);
  await toggle.waitFor();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  await page.getByText("Before you run").waitFor();
}

async function closePlaylistDetails(page) {
  const toggle = playlistDetails(page);
  if ((await toggle.getAttribute("aria-expanded")) === "true") {
    await toggle.click();
  }
  await page.getByText("Before you run").waitFor({ state: "hidden" });
}

async function shortfallLine(page) {
  await openPlaylistDetails(page);
  const locator = page.getByText(
    /This playlist is about \d+ minutes? short of your run/
  );
  const text = await locator.textContent();
  return (text || "").replace(/\s+/g, " ").trim();
}

const SHORT_AT_FIVE =
  "This playlist is about 11 minutes short of your run. Music will stop early unless you add songs or shorten the course.";
const SHORT_AT_FIVE_ADJUSTED =
  "This playlist is about 27 minutes short of your run. Music will stop early unless you add songs or shorten the course.";
const COVERAGE_INCOMPLETE =
  "Timing only holds if shuffle is off and crossfade matches what you enter below.";
const HILL_HINT =
  "Climbs add time, so later songs stay on the map. Descents keep your flat pace.";
const NO_ELEVATION =
  "This route has no elevation data, so timing stays flat.";

async function assertShortfallThenCovered(page) {
  const summary = page.getByRole("button", { name: /~11 min short/ });
  await summary.waitFor({ timeout: 5000 });
  if (await page.getByText(SHORT_AT_FIVE).isVisible()) {
    throw fail("playlist warning was expanded by default");
  }
  const crossfade = page.getByRole("spinbutton", {
    name: "Crossfade in Spotify (seconds)",
  });
  await crossfade.waitFor();
  if ((await crossfade.getAttribute("aria-invalid")) !== "true") {
    throw fail("crossfade was not marked required while collapsed and empty");
  }
  await page.getByText("Required", { exact: true }).waitFor();
  await openPlaylistDetails(page);
  await page.getByText(SHORT_AT_FIVE).waitFor({ timeout: 5000 });
  await page.getByText("Before you run").waitFor();
  await page.getByText("Shuffle is off in Spotify").waitFor();
  await page.getByText(CROSSFADE_HINT).waitFor();
  await page.getByText(CROSSFADE_EMPTY).waitFor();
  await closePlaylistDetails(page);
  await page.mouse.move(8, 8);
  await page.screenshot({ path: coverageShot("shortfall.png"), fullPage: true });
  console.log("coverage: shortfall 11 minutes");

  await setPace(page, "02", "00");
  await page.getByText(SHORT_AT_FIVE).waitFor({ state: "hidden", timeout: 5000 });
  await page.getByRole("button", { name: CHECKLIST_SUMMARY }).waitFor();
  await openPlaylistDetails(page);
  await page.getByText(COVERAGE_INCOMPLETE).waitFor({ timeout: 5000 });
  await page.getByText("Before you run").waitFor();
  await page.getByText(CROSSFADE_HINT).waitFor();
  await page.getByText(CROSSFADE_EMPTY).waitFor();
  await closePlaylistDetails(page);
  await page.getByText("Shuffle is off in Spotify").waitFor();
  await page.mouse.move(8, 8);
  await page.screenshot({
    path: coverageShot("checklist-incomplete.png"),
    fullPage: true,
  });
  console.log("coverage: shortfall hidden, checklist incomplete");
}

async function assertChecklistReady(page) {
  await page.getByRole("checkbox", { name: "Shuffle is off in Spotify" }).check();
  const crossfade = page.getByRole("spinbutton", {
    name: "Crossfade in Spotify (seconds)",
  });
  await crossfade.click();
  await crossfade.press("1");
  if (await page.getByText("Ready for the run").count()) {
    throw fail("checklist collapsed after the first crossfade digit");
  }
  await crossfade.press("2");
  const typed = await crossfade.inputValue();
  if (typed !== "12") {
    throw fail(`crossfade field is "${typed}" while typing, expected 12`);
  }
  await crossfade.blur();
  await page.getByText("Ready for the run").waitFor({ timeout: 5000 });
  await page.getByText(COVERAGE_INCOMPLETE).waitFor({ state: "hidden", timeout: 5000 });
  await page.getByText("Before you run").waitFor({ state: "hidden", timeout: 5000 });
  await page.mouse.move(8, 8);
  await page.screenshot({ path: coverageShot("ready.png"), fullPage: true });
  console.log("coverage: ready");

  const stored = await page.evaluate(() =>
    window.localStorage.getItem("runifly-spotify-crossfade-seconds")
  );
  if (stored !== "12") {
    throw fail(`crossfade storage was ${JSON.stringify(stored)}, expected "12"`);
  }
}

async function assertCrossfadeSurvivesReload(page) {
  await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await page.getByText("Fixtures", { exact: true }).waitFor();
  if (!page.url().includes("fixtures=1")) {
    throw fail(`fixtures query was lost after reload: ${page.url()}`);
  }
  await page.getByRole("row").filter({ hasText: "Fixture Songs" }).click();
  const restored = page.getByRole("spinbutton", {
    name: "Crossfade in Spotify (seconds)",
  });
  await restored.waitFor({ timeout: 10000 });
  const started = Date.now();
  let value = "";
  while (Date.now() - started < 5000) {
    value = await restored.inputValue();
    if (value === "12") break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (value !== "12") {
    throw fail(`crossfade field is "${value}" after reload, expected 12`);
  }
  if (
    await page
      .getByRole("checkbox", { name: "Shuffle is off in Spotify" })
      .isChecked()
  ) {
    throw fail("shuffle stayed ticked after reload");
  }
  console.log("coverage: crossfade persisted");
}

async function assertShortfallRefreshes(page) {
  await page.getByLabel("Course GPX file").setInputFiles(gpxPath);
  await page.getByRole("heading", { level: 1, name: /Fixture Climb/ }).waitFor();
  const before = await shortfallLine(page);
  if (!before) throw fail("shortfall missing after reload");
  await setPace(page, "05", "00");
  const paceStarted = Date.now();
  let after = before;
  while (Date.now() - paceStarted < 5000) {
    after = await shortfallLine(page);
    if (after && after !== before) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!after || after === before) {
    throw fail(`shortfall did not refresh (still ${before})`);
  }
  console.log(`coverage: warning refreshed from "${before}" to "${after}"`);
}

function hillSwitch(page) {
  return page.getByRole("switch", { name: "Adjust for hills" });
}

async function waitForHillAdjust(page, on) {
  const hill = hillSwitch(page);
  await hill.waitFor({ timeout: 10000 });
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if ((await hill.isChecked()) === on) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const checked = await hill.isChecked();
  throw fail(
    `Adjust for hills was ${checked ? "on" : "off"}, expected ${on ? "on" : "off"}`
  );
}

async function setHillAdjust(page, on) {
  const hill = hillSwitch(page);
  await hill.waitFor({ timeout: 10000 });
  if ((await hill.isChecked()) !== on) await hill.click();
  await waitForHillAdjust(page, on);
}

async function setClimbCost(page, text) {
  const cost = page.getByRole("spinbutton", {
    name: "Climb cost (seconds per metre)",
  });
  await cost.click();
  await cost.fill(text);
  await cost.press("Tab");
  const started = Date.now();
  let value = "";
  while (Date.now() - started < 5000) {
    value = await cost.inputValue();
    if (value === text) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw fail(`climb cost is "${value}", expected ${text}`);
}

async function songKilometres(page, name) {
  const row = songRow(page, name);
  await row.first().waitFor({ timeout: 10000 });
  const cells = await cellText(row.first());
  return cells.find((cell) => /^\d+(\.\d+)? - \d+(\.\d+)?$/.test(cell)) || "";
}

async function waitForKilometres(page, name, expected) {
  const started = Date.now();
  let km = "";
  while (Date.now() - started < 8000) {
    km = await songKilometres(page, name);
    if (km === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw fail(`${name} km was "${km}", expected ${expected}`);
}

async function clickSongBand(page, kilometre) {
  const svg = page.locator(".course-viewer svg.elevation-plot");
  const box = await svg.boundingBox();
  if (!box) throw fail("elevation chart has no box");
  const x = box.x + 10 + (kilometre / 4) * (box.width - 10);
  const y = box.y + box.height / 2;
  await page.mouse.click(x, y);
}

async function clickClimbBand(page) {
  await clickSongBand(page, 1);
}

async function songJumpTransitions(page, songName) {
  return page.evaluate((name) => {
    const row = [...document.querySelectorAll("tr")].find((candidate) =>
      (candidate.textContent || "").includes(name)
    );
    if (!row) return null;
    const cells = [...row.querySelectorAll("td")];
    return {
      highlighted: row.classList.contains("song-jump-highlight"),
      fade: row.classList.contains("song-jump-fade"),
      cell: getComputedStyle(cells[1] ?? cells[0]).transition,
      first: getComputedStyle(cells[0]).transition,
    };
  }, songName);
}

async function assertClearedTransition(page, songName, label) {
  const cleared = await songJumpTransitions(page, songName);
  if (!cleared || cleared.highlighted) {
    throw fail(`${label} still highlighted ${songName}`);
  }
  if (cleared.cell !== "none" || cleared.first !== "none") {
    throw fail(
      `${label} transition was "${cleared.cell}" / "${cleared.first}", expected none`
    );
  }
}

async function assertSongJumpTransition(page) {
  await clickClimbBand(page);
  await page
    .locator("tr.song-jump-highlight")
    .filter({ hasText: "The Climb" })
    .waitFor({ timeout: 3000 });
  const heldStyle = await songJumpTransitions(page, "The Climb");
  if (!heldStyle || !heldStyle.highlighted || heldStyle.fade) {
    throw fail("chart click did not hold The Climb highlight");
  }
  if (heldStyle.cell !== "none" || heldStyle.first !== "none") {
    throw fail(
      `held jump transition was "${heldStyle.cell}" / "${heldStyle.first}", expected none`
    );
  }

  const fadeStarted = Date.now();
  let fading = heldStyle;
  while (Date.now() - fadeStarted < 2000) {
    fading = await songJumpTransitions(page, "The Climb");
    if (fading?.fade) break;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  if (!fading?.fade) throw fail("jump highlight did not start fading");
  if (
    !/0\.32s|320ms/.test(fading.cell) ||
    !fading.cell.includes("cubic-bezier(0.23, 1, 0.32, 1)")
  ) {
    throw fail(`fade jump transition was "${fading.cell}"`);
  }
  if (!fading.first.includes("box-shadow")) {
    throw fail(`fade first-cell transition was "${fading.first}"`);
  }

  await assertJumpClearTransitions(page);
  console.log(
    "jump: held transition none, fade 320ms, clear transition none"
  );
}

async function assertJumpClearTransitions(page) {
  await clickSongBand(page, 0.3);
  await page
    .locator("tr.song-jump-highlight")
    .filter({ hasText: "Warm Up" })
    .waitFor({ timeout: 3000 });
  await assertClearedTransition(page, "The Climb", "jump to another row");

  await page
    .locator("tr")
    .filter({ hasText: "Warm Up" })
    .locator(".anticon")
    .first()
    .dispatchEvent("pointerdown", {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 12,
      clientY: 12,
    });
  await assertClearedTransition(page, "Warm Up", "drag start");
  await page.evaluate(() => {
    document.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        pointerId: 1,
        isPrimary: true,
        button: 0,
      })
    );
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await clickClimbBand(page);
  const reduced = await songJumpTransitions(page, "The Climb");
  if (!reduced || reduced.cell !== "none" || reduced.first !== "none") {
    throw fail(
      `reduced-motion jump transition was "${reduced?.cell}" / "${reduced?.first}"`
    );
  }
  const clearStarted = Date.now();
  while (Date.now() - clearStarted < 2000) {
    const current = await songJumpTransitions(page, "The Climb");
    if (current && !current.highlighted) break;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  await assertClearedTransition(page, "The Climb", "reduced-motion clear");
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

async function readSongBand(page) {
  return page.evaluate(() => {
    const svg = document.querySelector(".course-viewer svg.elevation-plot");
    const rect = svg && svg.querySelector(".hoveredSongRect");
    const callout = svg && svg.querySelector(".hoveredCallout");
    if (!svg || !rect) return null;
    const width = Number(rect.getAttribute("width"));
    if (!(width > 1)) return null;
    const svgBox = svg.getBoundingClientRect();
    const rectBox = rect.getBoundingClientRect();
    const plot = svg.querySelector("g");
    const transform = plot ? plot.getAttribute("transform") || "" : "";
    const margin = /translate\(\s*([-\d.]+)/.exec(transform);
    return {
      svgWidth: svgBox.width,
      marginLeft: margin ? Number(margin[1]) : null,
      left: rectBox.left - svgBox.left,
      right: rectBox.right - svgBox.left,
      callout: (callout?.textContent || "").replace(/\s+/g, " ").trim(),
    };
  });
}

async function readStartMarks(page) {
  return page.evaluate(() => {
    const svg = document.querySelector(".course-viewer svg.elevation-plot");
    if (!svg) return null;
    const plot = svg.querySelector("g");
    const transform = plot ? plot.getAttribute("transform") || "" : "";
    const margin = /translate\(\s*([-\d.]+)/.exec(transform);
    const axis = plot ? plot.querySelector("g") : null;
    const axisTransform = axis ? axis.getAttribute("transform") || "" : "";
    const baseline = /translate\(\s*[-\d.]+,\s*([-\d.]+)/.exec(axisTransform);
    const profile = svg.querySelector("path");
    const lines = [...svg.querySelectorAll(".songStartLine")].map((line) => ({
      x: Number(line.getAttribute("x1")),
      y1: Number(line.getAttribute("y1")),
      y2: Number(line.getAttribute("y2")),
      stroke: line.getAttribute("stroke"),
      width: line.getAttribute("stroke-width"),
      dash: line.getAttribute("stroke-dasharray"),
      transition: line.style.transition,
    }));
    const labels = [...svg.querySelectorAll(".songStartLabel")].map((label) => ({
      text: (label.textContent || "").trim(),
      x: Number(label.getAttribute("x")),
      y: Number(label.getAttribute("y")),
      fill: label.getAttribute("fill"),
    }));
    const order = [...svg.children].map(
      (child) => child.getAttribute("class") || child.tagName.toLowerCase()
    );
    return {
      svgWidth: svg.getBoundingClientRect().width,
      marginLeft: margin ? Number(margin[1]) : null,
      baseline: baseline ? Number(baseline[1]) : null,
      profile: profile ? profile.getAttribute("stroke") : null,
      lines,
      labels,
      order,
    };
  });
}

function expectedStartX(marks, kilometre, distanceKm) {
  const plotWidth = marks.svgWidth - marks.marginLeft;
  return (kilometre / distanceKm) * plotWidth;
}

async function assertSongStarts(page, expected, distanceKm) {
  const marks = await readStartMarks(page);
  if (!marks || marks.marginLeft === null || marks.baseline === null) {
    throw fail("song start lines were not drawn");
  }
  const slack = 1.5;
  for (const song of expected) {
    const from = Number(song.km.split(" - ")[0]);
    const x = expectedStartX(marks, from, distanceKm);
    const line = marks.lines.find((item) => Math.abs(item.x - x) <= slack);
    if (from === 0) {
      if (line) throw fail(`${song.name} drew a start line at kilometre 0`);
      continue;
    }
    if (!line) {
      throw fail(
        `${song.name} start line missing at ${x.toFixed(1)} px for km ${from}`
      );
    }
    if (line.width !== "1" || line.dash) {
      throw fail(`${song.name} start line was not a 1px solid stroke`);
    }
    if (line.y1 !== 0 || Math.abs(line.y2 - marks.baseline) > 0.5) {
      throw fail(
        `${song.name} start line ran ${line.y1}-${line.y2}, baseline is ${marks.baseline}`
      );
    }
    if (line.transition !== "none") {
      throw fail(`${song.name} start line transition was "${line.transition}"`);
    }
    if (line.stroke && line.stroke === marks.profile) {
      throw fail(`${song.name} start line used the elevation colour`);
    }
  }
  const numbers = expected
    .map((song, index) => ({
      text: String(index + 1),
      from: Number(song.km.split(" - ")[0]),
    }))
    .filter((song) => song.from > 0);
  const labelText = marks.labels.map((label) => label.text);
  if (labelText.join(",") !== numbers.map((song) => song.text).join(",")) {
    throw fail(
      `start labels were ${labelText.join(", ") || "(none)"}, expected ${numbers
        .map((song) => song.text)
        .join(", ")}`
    );
  }
  for (const label of marks.labels) {
    if (label.y !== 4) throw fail(`start label ${label.text} y was ${label.y}`);
    const line = marks.lines.find((item) => Math.abs(item.x + 3 - label.x) < 0.01);
    if (!line) {
      throw fail(`start label ${label.text} was not 3px to the right of its line`);
    }
  }
  console.log(
    `start lines: ${numbers
      .map((song) => `${song.text} @ km ${song.from}`)
      .join(", ")}; labels ${labelText.join(", ")}`
  );
}

async function assertHoveredStartLine(page, song, distanceKm) {
  const from = Number(song.km.split(" - ")[0]);
  const marks = await readStartMarks(page);
  if (!marks) throw fail(`${song.name} start lines disappeared while hovered`);
  const bandAt = marks.order.indexOf("hoveredSongRect");
  const linesAt = marks.order.indexOf("songStarts");
  const calloutAt = marks.order.indexOf("hoveredCallout");
  if (!(bandAt !== -1 && linesAt > bandAt && calloutAt > linesAt)) {
    throw fail(`chart layer order was ${marks.order.join(", ")}`);
  }
  if (from === 0) {
    const strokes = new Set(marks.lines.map((line) => line.stroke));
    if (strokes.size > 1) {
      throw fail(`${song.name} recoloured a start line from kilometre 0`);
    }
    return;
  }
  const x = expectedStartX(marks, from, distanceKm);
  const line = marks.lines.find((item) => Math.abs(item.x - x) <= 1.5);
  const others = marks.lines.filter((item) => item !== line);
  if (!line || line.width !== "1") {
    throw fail(`${song.name} hovered start line was missing`);
  }
  if (others.length && others.every((item) => item.stroke === line.stroke)) {
    throw fail(`${song.name} start line did not darken while hovered`);
  }
  if (others.some((item) => item.stroke === line.stroke)) {
    throw fail(`${song.name} hover darkened more than its own start line`);
  }
}

async function assertStartLinesAtRest(page) {
  const started = Date.now();
  let strokes = [];
  while (Date.now() - started < 2000) {
    const marks = await readStartMarks(page);
    strokes = marks ? marks.lines.map((line) => line.stroke) : [];
    if (new Set(strokes).size <= 1 && strokes.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw fail(`start lines kept a hover colour: ${strokes.join(" | ")}`);
}

async function hoveredBand(page, songName) {
  const started = Date.now();
  let band = null;
  while (Date.now() - started < 5000) {
    band = await readSongBand(page);
    if (band && band.callout.includes(songName)) return band;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw fail(`${songName} band was ${band ? JSON.stringify(band) : "missing"}`);
}

async function shootBox(page, locator, filename) {
  const box = await locator.boundingBox();
  if (!box) throw fail(`could not frame ${filename}`);
  await page.screenshot({
    path: path.join(evidenceDir, filename),
    clip: {
      x: Math.max(0, box.x),
      y: Math.max(0, box.y),
      width: box.width,
      height: box.height,
    },
  });
}

async function openHillNotes(page) {
  const notes = page.getByRole("button", { name: "Hill timing notes" });
  await notes.waitFor();
  if (!(await page.getByText(HILL_HINT).isVisible())) {
    await notes.click();
  }
  await page.getByText(HILL_HINT).waitFor();
}

async function closeHillNotes(page) {
  if (!(await page.getByText(HILL_HINT).isVisible())) return;
  await page.getByRole("button", { name: "Hill timing notes" }).click();
  await page.getByText(HILL_HINT).waitFor({ state: "hidden" });
}

async function assertHillsRowStaysShort(page) {
  const hills = page.getByRole("region", { name: "Hills" });
  const offBox = await hills.boundingBox();
  await setHillAdjust(page, true);
  const onBox = await hills.boundingBox();
  if (!offBox || !onBox) throw fail("could not measure the hills row");
  if (onBox.height > offBox.height + 8) {
    throw fail(
      `hills row grew from ${offBox.height.toFixed(1)}px to ${onBox.height.toFixed(1)}px`
    );
  }
  console.log(
    `hill: row stayed ${offBox.height.toFixed(1)}px off to ${onBox.height.toFixed(1)}px on`
  );
}

async function assertHillDefaultsOnThenOff(page) {
  await waitForHillAdjust(page, true);
  if (await page.getByText(HILL_HINT).count()) {
    throw fail("hill notes were in the page before they were opened");
  }
  await setHillAdjust(page, false);
  if (
    await page.getByText(HILL_HINT).count()
  ) {
    throw fail("hill hint stayed up after Adjust for hills was turned off");
  }
  console.log("hill: Adjust for hills defaulted on, then off");
}

async function assertClimbBoundary(page) {
  await page.setViewportSize({ width: 1440, height: 2000 });
  await setPace(page, "03", "00");
  await waitForKilometres(page, "Warm Up", "0 - 1");
  await waitForKilometres(page, "The Climb", "0.93 - 2.27");
  await waitForKilometres(page, "Easy Descent", "2.2 - 2.7");
  await songRow(page, "The Climb").first().hover();
  const flatBand = await hoveredBand(page, "The Climb");
  const flatStarts = await readStartMarks(page);
  await shootBox(page, page.locator(".course-viewer"), "hill-markers-flat.png");

  await assertHillsRowStaysShort(page);
  await openHillNotes(page);
  await page
    .getByText(
      "Default 6 (about Naismith). Raise it if you hike the hills; set 0 for flat timing."
    )
    .waitFor();
  await closeHillNotes(page);
  const costValue = await page
    .getByRole("spinbutton", { name: "Climb cost (seconds per metre)" })
    .inputValue();
  if (costValue !== "6") throw fail(`climb cost is "${costValue}", expected 6`);
  await shootBox(page, page.getByRole("region", { name: "Hills" }), "hill-controls.png");

  await waitForKilometres(page, "Warm Up", "0 - 1");
  await waitForKilometres(page, "The Climb", "0.93 - 2.04");
  await waitForKilometres(page, "Easy Descent", "2.03 - 2.12");
  await songRow(page, "The Climb").first().hover();
  const adjustedBand = await hoveredBand(page, "The Climb");
  const adjustedStarts = await readStartMarks(page);
  await shootBox(page, page.locator(".course-viewer"), "hill-markers-adjusted.png");
  if (!(adjustedBand.right < flatBand.right - 5)) {
    throw fail(
      `The Climb band ended at ${adjustedBand.right.toFixed(1)} px with hills on, flat was ${flatBand.right.toFixed(1)} px`
    );
  }
  const flatXs = (flatStarts?.lines ?? []).map((line) => line.x).sort((a, b) => a - b);
  const adjustedXs = (adjustedStarts?.lines ?? [])
    .map((line) => line.x)
    .sort((a, b) => a - b);
  if (flatXs.length < 2 || adjustedXs.length < 2) {
    throw fail("hill chart was missing song start lines");
  }
  if (Math.abs(flatXs[0] - adjustedXs[0]) > 1.5) {
    throw fail(
      `The Climb start line moved from ${flatXs[0].toFixed(1)} px to ${adjustedXs[0].toFixed(1)} px`
    );
  }
  if (!(adjustedXs[adjustedXs.length - 1] < flatXs[flatXs.length - 1] - 5)) {
    throw fail(
      `Easy Descent start line stayed at ${adjustedXs[adjustedXs.length - 1].toFixed(1)} px, flat was ${flatXs[flatXs.length - 1].toFixed(1)} px`
    );
  }
  console.log(
    `hill: The Climb km 0.93 - 2.27 flat, 0.93 - 2.04 adjusted (band ${flatBand.right.toFixed(1)} px to ${adjustedBand.right.toFixed(1)} px)`
  );
}

async function assertClimbCostZero(page) {
  await setClimbCost(page, "0");
  await waitForKilometres(page, "The Climb", "0.93 - 2.27");
  await waitForKilometres(page, "Easy Descent", "2.2 - 2.7");
  console.log("hill: climb cost 0 matches flat");
}

async function assertHillSettingsSurviveReload(page) {
  await setClimbCost(page, "8");
  await setHillAdjust(page, true);
  await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await page.getByText("Fixtures", { exact: true }).waitFor();
  if (!page.url().includes("fixtures=1")) {
    throw fail(`fixtures query was lost after hill reload: ${page.url()}`);
  }
  await waitForHillAdjust(page, true);
  await openHillNotes(page);
  await closeHillNotes(page);
  const restored = page.getByRole("spinbutton", {
    name: "Climb cost (seconds per metre)",
  });
  await restored.waitFor();
  const started = Date.now();
  let restoredCost = "";
  while (Date.now() - started < 5000) {
    restoredCost = await restored.inputValue();
    if (restoredCost === "8") break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (restoredCost !== "8") {
    throw fail(`climb cost is "${restoredCost}" after reload, expected 8`);
  }
  console.log("hill: toggle and climb cost 8 survived reload");
}

async function assertAdjustedShortfall(page) {
  await page.getByRole("row").filter({ hasText: "Fixture Songs" }).click();
  await songRow(page, "Warm Up").waitFor();
  await page.getByLabel("Course GPX file").setInputFiles(gpxPath);
  await page.getByRole("heading", { level: 1, name: /Fixture Climb/ }).waitFor();
  await setClimbCost(page, "6");
  await setHillAdjust(page, true);
  await setPace(page, "05", "00");
  await openPlaylistDetails(page);
  await page.getByText(SHORT_AT_FIVE_ADJUSTED).waitFor({ timeout: 8000 });
  console.log("hill: coverage shortfall 27 minutes on the adjusted total");
}

async function assertNoElevation(page) {
  await page.getByLabel("Course GPX file").setInputFiles(flatGpxPath);
  await page.getByRole("heading", { level: 1, name: /Fixture Flat/ }).waitFor();
  await page.getByText(NO_ELEVATION).waitFor();
  if (await hillSwitch(page).count()) {
    throw fail("Adjust for hills was shown on a course with no elevation");
  }
  if (
    await page
      .getByRole("spinbutton", { name: "Climb cost (seconds per metre)" })
      .count()
  ) {
    throw fail("climb cost was shown on a course with no elevation");
  }
  await shootBox(page, page.getByRole("region", { name: "Hills" }), "hill-no-elevation.png");
  console.log("hill: no elevation message");
}

async function assertHillTiming(page) {
  await assertClimbBoundary(page);
  await assertClimbCostZero(page);
  await assertHillSettingsSurviveReload(page);
  await assertAdjustedShortfall(page);
  await assertNoElevation(page);
}

async function setCrossfade(page, text) {
  const crossfade = page.getByRole("spinbutton", {
    name: "Crossfade in Spotify (seconds)",
  });
  await crossfade.click();
  await crossfade.fill(text);
  const started = Date.now();
  let value = "";
  while (Date.now() - started < 5000) {
    value = await crossfade.inputValue();
    if (value === text) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (value !== text) {
    throw fail(`crossfade field is "${value}", expected ${JSON.stringify(text)}`);
  }
  await crossfade.blur();
}

async function readStoredCrossfade(page) {
  return page.evaluate(() =>
    window.localStorage.getItem("runifly-spotify-crossfade-seconds")
  );
}

async function assertSongTiming(page, expected, distanceKm, label) {
  for (const song of expected) {
    await waitForSong(page, song);
    console.log(
      `${label}: ${song.name} | song ${song.song} | km ${song.km} | race ${song.race}`
    );
  }
  for (const song of expected) {
    await assertSongBand(page, song, distanceKm);
  }
  await assertSongStarts(page, expected, distanceKm);
  await page.mouse.move(8, 8);
  await assertStartLinesAtRest(page);
}

async function assertCrossfadeShiftsTiming(page) {
  await setPace(page, "05", "00");
  const distanceKm = Number(
    await page.getByRole("spinbutton", { name: "Distance (km)" }).inputValue()
  );
  await assertSongTiming(page, songsWithCrossfade, distanceKm, "crossfade 12");

  await setCrossfade(page, "0");
  if ((await readStoredCrossfade(page)) !== "0") {
    throw fail("crossfade 0 was not stored");
  }
  await assertSongTiming(page, songs, distanceKm, "crossfade 0");

  await setCrossfade(page, "");
  if ((await readStoredCrossfade(page)) !== null) {
    throw fail("a blank crossfade stayed in storage");
  }
  await assertSongTiming(page, songs, distanceKm, "crossfade blank");

  await setCrossfade(page, "12");
  if ((await readStoredCrossfade(page)) !== "12") {
    throw fail("crossfade 12 was not restored");
  }
  await waitForSong(page, songsWithCrossfade[1]);
  console.log("crossfade: 12 shifts starts, 0 and blank match the unset timing");
}

async function assertPlaylistCoverage(page) {
  await assertShortfallThenCovered(page);
  await assertChecklistReady(page);
  await assertCrossfadeShiftsTiming(page);
  await assertCrossfadeSurvivesReload(page);
  await assertShortfallRefreshes(page);
}

async function waitForSong(page, song) {
  const row = songRow(page, song.name);
  await row.first().waitFor({ timeout: 10000 });
  const started = Date.now();
  let cells = [];
  while (Date.now() - started < 10000) {
    cells = await cellText(row.first());
    if (
      cells.includes(song.song) &&
      cells.includes(song.km) &&
      cells.includes(song.race)
    ) {
      return cells;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw fail(
    `${song.name} cells were ${JSON.stringify(cells)}, expected song ${song.song}, km ${song.km}, race ${song.race}`
  );
}

async function assertSongBand(page, song, distanceKm) {
  const [from, to] = song.km.split(" - ").map(Number);
  await songRow(page, song.name).first().hover();
  const started = Date.now();
  let band = null;
  while (Date.now() - started < 5000) {
    band = await readSongBand(page);
    if (band) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!band || band.marginLeft === null) {
    throw fail(`${song.name} band was not drawn on the chart`);
  }
  const plotWidth = band.svgWidth - band.marginLeft;
  const expectedLeft = band.marginLeft + (from / distanceKm) * plotWidth;
  const expectedRight = band.marginLeft + (to / distanceKm) * plotWidth;
  const slack = 1.5;
  if (
    Math.abs(band.left - expectedLeft) > slack ||
    Math.abs(band.right - expectedRight) > slack
  ) {
    throw fail(
      `${song.name} band edges were ${band.left.toFixed(1)}-${band.right.toFixed(1)} px, expected ${expectedLeft.toFixed(1)}-${expectedRight.toFixed(1)} for km ${from}-${to} on a ${distanceKm} km chart`
    );
  }
  if (!band.callout.includes(song.name)) {
    throw fail(`${song.name} callout was "${band.callout}"`);
  }
  await assertHoveredStartLine(page, song, distanceKm);
  console.log(
    `${song.name} band km ${from} - ${to} at ${band.left.toFixed(1)}-${band.right.toFixed(1)} px`
  );
}

async function drive(external, pageErrors) {
  console.log("\nverify-runifly: browser");
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      env: { ...process.env, TZ: "UTC" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw fail(
      `Could not launch Chromium. Run \`yarn playwright install chromium\` and retry.\n${message}`
    );
  }
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  try {
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  await page.route("**/*", (route) => {
    let host = "";
    try {
      host = new URL(route.request().url()).hostname;
    } catch {
      host = "";
    }
    if (host !== "127.0.0.1" && host !== "localhost") {
      external.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });

  await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await page.getByText("Runifly", { exact: true }).first().waitFor();
  await page.getByText("Fixtures", { exact: true }).waitFor();
  if (!page.url().startsWith(`http://127.0.0.1:${port}/`)) {
    throw fail(`page left the origin: ${page.url()}`);
  }
  if (!page.url().includes("fixtures=1")) {
    throw fail(`fixtures query was lost: ${page.url()}`);
  }

  await page.getByRole("row").filter({ hasText: "Fixture Songs" }).click();
  await songRow(page, "Warm Up").waitFor();

  await page.getByLabel("Course GPX file").setInputFiles(gpxPath);
  await page.getByRole("heading", { level: 1, name: /Fixture Climb/ }).waitFor();

  const distance = page.getByRole("spinbutton", { name: "Distance (km)" });
  const distanceValue = await distance.inputValue();
  if (distanceValue !== "4") {
    throw fail(`distance field is "${distanceValue}", expected 4`);
  }

  await assertHillDefaultsOnThenOff(page);
  await setPace(page);

  const rendered = [];
  for (const song of songs) {
    const cells = await waitForSong(page, song);
    rendered.push({ song, cells });
    console.log(
      `${song.name} | song ${song.song} | km ${song.km} | race ${song.race}`
    );
  }

  await page.keyboard.press("Escape");
  await page
    .locator(".ant-picker-dropdown:not(.ant-picker-dropdown-hidden)")
    .waitFor({ state: "hidden", timeout: 3000 })
    .catch(() => {});
  const paceAfter = await page.getByRole("textbox", { name: "Pace" }).inputValue();
  if (paceAfter !== "05:00") {
    throw fail(`pace field changed to "${paceAfter}" while closing the picker`);
  }

  // Band edges use the same margin as ElevationGraph: the plot is shifted
  // right by translate(10, …) and the scale width is the svg width minus that.
  const distanceKm = Number(distanceValue);
  for (const song of songs) {
    await assertSongBand(page, song, distanceKm);
  }
  await assertSongStarts(page, songs, distanceKm);
  await page.mouse.move(8, 8);
  await assertStartLinesAtRest(page);
  await assertSongJumpTransition(page);

  const shot = path.join(evidenceDir, "song-table.png");
  await page.screenshot({ path: shot, fullPage: true });
  const lines = [
    `url: ${page.url()}`,
    "course: Fixture Climb",
    `distanceKm: ${distanceValue}`,
    "pace: 05:00",
    `externalRequests: ${external.length}`,
    ...rendered.map(
      ({ song, cells }) => `${song.name}: ${cells.join(" | ")}`
    ),
  ];
  fs.writeFileSync(path.join(evidenceDir, "song-table.txt"), `${lines.join("\n")}\n`);
  console.log(`course: Fixture Climb`);
  console.log(`distanceKm: ${distanceValue}`);
  console.log("pace: 05:00");
  console.log(`externalRequests: ${external.length}`);
  console.log(`pageUrl: ${page.url()}`);

  await assertPlaylistCoverage(page);
  await assertHillTiming(page);

  if (external.length) {
    throw fail(`external requests:\n${external.join("\n")}`);
  }
  if (!page.url().startsWith(`http://127.0.0.1:${port}/`)) {
    throw fail(`page left the origin after the journey: ${page.url()}`);
  }
  if (pageErrors.length) {
    throw fail(`page errors:\n${pageErrors.join("\n")}`);
  }
  } catch (error) {
    try {
      await page.screenshot({
        path: path.join(evidenceDir, "failure.png"),
        fullPage: true,
      });
    } catch {
      // The page may already be gone.
    }
    throw error;
  } finally {
    await browser.close();
  }
}

function confirmEvidence(failures) {
  const names = [
    "song-table.png",
    "hill-markers-flat.png",
    "hill-markers-adjusted.png",
    "hill-controls.png",
    "hill-no-elevation.png",
  ];
  for (const name of names) {
    const shot = path.join(evidenceDir, name);
    if (fs.existsSync(shot)) {
      const size = fs.statSync(shot).size;
      console.log(
        `\nevidence: ${path.relative(root, shot)} (${size} bytes, still present after cleanup)`
      );
    } else if (failures.length === 0) {
      failures.push(fail(`${name} is missing after cleanup`));
    }
  }
}

async function main() {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const failures = [];
  let preview = null;

  try {
    await run("unit tests", "yarn", ["test"]);
  } catch (error) {
    failures.push(error);
  }
  try {
    await run("lint", "yarn", ["lint"]);
  } catch (error) {
    failures.push(error);
  }
  let built = false;
  try {
    await run("build", "yarn", ["build"], buildEnv);
    built = true;
  } catch (error) {
    failures.push(error);
  }

  if (built) {
    try {
      const busy = listeningPids(port);
      if (busy.pids.size > 0) {
        throw fail(
          `port ${port} is already in use. Set VERIFY_PORT to a free port and run again.\n${busy.out}`
        );
      }
      console.log(`\nverify-runifly: launch ${pageUrl}`);
      preview = startPreview(path.join(evidenceDir, "preview.log"));
      await waitForHttp(preview);
      await doctor(preview);
      const external = [];
      const pageErrors = [];
      try {
        await drive(external, pageErrors);
      } finally {
        // drive closes the browser on success. On failure, close any leftover.
      }
    } catch (error) {
      failures.push(error);
    }
  }

  if (preview) {
    const previewPid = preview.pid;
    await stopProcessTree(previewPid);
    const still = listeningPids(port);
    const leaked = [...still.pids].filter((pid) => processTree(previewPid).has(pid));
    if (leaked.length) {
      failures.push(
        fail(
          `preview still listening on ${port} after cleanup (pid ${leaked.join(",")})`
        )
      );
    }
    preview = null;
  }

  confirmEvidence(failures);

  if (failures.length) {
    console.error("\nverify-runifly: FAIL");
    for (const error of failures) {
      console.error(error instanceof Error ? error.message : error);
    }
    process.exitCode = 1;
    return;
  }
  console.log("\nverify-runifly: PASS");
}

main().catch((error) => {
  console.error("\nverify-runifly: FAIL");
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
