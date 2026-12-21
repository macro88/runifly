# Song timing

Each song row shows when that track starts and ends on the course: a kilometre range and a race-time range. The ranges follow the pace and the track lengths, in playlist order.

## Sub-features

- `timing-km` shows `lapFrom - lapTo` in the `KM` column. Those fields are kilometres, despite the name.
- `timing-race` shows the race-time range computed from cumulative song length.
- `timing-order` keeps playlist order. With no crossfade, the next song starts where the previous one ended. An entered crossfade starts it that many seconds earlier, and never earlier than the previous song started.

## How to get to it (user POV)

- Select a playlist, load a course, and set a pace. The table under the chart updates its `KM` and `Race Time` columns.
- Reordering rows is a separate gesture (drag the handle). Verification does not reorder.

## Driving it with verify-runifly

Preconditions:

- Fixture playlist selected, `fixtures/fixture-climb.gpx` loaded, pace textbox `05:00`.
- `yarn verify` is the command that reaches this state and checks it.
- Expected cell text, hand-computed for durations 180 s, 240 s, and 90.5 s at 300 seconds per kilometre:

  - `Warm Up`: song `3:00`, km `0 - 0.6`, race `0:00 - 3:00`
  - `The Climb`: song `4:00`, km `0.6 - 1.4`, race `3:00 - 7:00`
  - `Easy Descent`: song `1:31`, km `1.4 - 1.7`, race `7:00 - 8:31`

- **Read the rows.** For each song name, the script waits until the `tr` containing that name has `td` text for the three strings above. It prints `Name | song … | km … | race …`. `getByRole("row")` and `getByRole("cell")` do not match these rows: the sortable attributes set `role="button"` on the `<tr>`.
- **Save the proof.** The script writes `evidence/song-table.png` (full page, table visible) and `evidence/song-table.txt` (cell text). Exit code 0 and `verify-runifly: PASS` are required as well.
- **Check the chart band.** After the three rows match, the script hovers each song row and reads `.hoveredSongRect`. The band's left and right edges must sit at that song's kilometres on the 4 km course: edge = plot origin + (km / 4) × plot width. The callout text contains the song name. This checks the chart scale. It does not replace the table strings above.
- **Check the jump highlight transition.** After the start-line check, the script clicks The Climb's chart band and reads the computed `transition` on the highlighted row. While the highlight is held, each cell is `none`. During the fade, the cells use `320ms` and `cubic-bezier(0.23, 1, 0.32, 1)`, and the first cell also transitions `box-shadow`. Immediately after the highlight class is removed — jumping to another row, starting a row drag, and the reduced-motion clear — the cells stay `none`.
- **Check start lines.** A song whose kilometre starts at 0 has no line. Each later start has a 1px solid line at that kilometre, from the top of the plot to the axis baseline. The line sits above the hover band and below the callout. Hovering a row turns that line a different colour from the others; leaving the row puts it back. Labels are the `#` column numbers, `2` and `3` on this course, 4px below the top of the plot and 3px to the right of the line. The same check runs again for the crossfade-shifted kilometres.
- **Enter a crossfade.** After the checklist stores crossfade `12` and the pace is set back to `05:00`, the same rows and bands are read again. Warm Up stays `0 - 0.6` and `0:00 - 3:00`. The Climb is `0.56 - 1.36` and `2:48 - 6:48`. Easy Descent is `1.32 - 1.62` and `6:36 - 8:07`. Crossfade `0`, then a cleared field, both return the three rows and bands to the list above. The field is set back to `12` before the reload.

The same numbers are asserted without the browser in `src/data/timing.test.ts` against `updateTimingData`. `1.7` is `parseFloat((510.5 / 300).toFixed(2))`, not the unrounded `1.7016…`. `8:31` is `Math.round(30.5)` inside `formatTimeFromSeconds`, not `8:30`.

## Gotchas

- These strings are the flat baseline with no crossfade entered. The journey turns Adjust for hills off before it reads them. Fixture Climb would otherwise start with the toggle on, and at `05:00` these songs still finish before the climb, but the coverage sentences would not. A pull request that changes the flat timing formula updates this file's list, the `songs` array in `scripts/verify.mjs`, and `src/data/timing.test.ts` together. The crossfade shift is a separate read in the same journey, locked by `songsWithCrossfade` in `scripts/verify.mjs`. A pull request that only fixes GPX distance, laps, or the chart does not change these strings. Flat song timing does not read the GPX. Hill timing does, and it is checked separately, after crossfade 12 is stored.
- The song table is the timing oracle. The band-edge check uses the same kilometre numbers as a chart scale, not as a second timing formula. Do not assert lap totals or `createFakeGpx` in this journey. Details are in the skill section "Baseline that later fixes will move".
- Kilometre cells are the pace-sensitive proof. Race times do not change when the pace changes, so a race-time match on its own does not prove the pace was applied.
- Matching `0 - 0.6` as a substring of a longer cell is not enough for a future edit. The helper compares whole `td` strings.
- Song rows are not `role="row"`. A locator written that way times out even when the titles are on screen.
- Dragging a row calls the same timing function. This journey does not drag, so it does not prove reorder.
