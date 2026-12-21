import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { theme } from "antd";
import * as d3 from "d3";
const { useToken } = theme;
import { usePlaylistContext } from "../data/PlaylistContext";
import { useCourseContext } from "../data/CourseContext";
import { RuniflySong } from "../hooks/useSpotifyPlaylist";
import {
  courseKilometres,
  elevationSamples,
  kilometreAtPlotX,
  kilometreX,
  songAtKilometre,
  songStartLines,
  wholeKilometreTicks,
  type ElevationSample,
} from "./elevationGeometry";

const setupSvg = (svgRef: React.RefObject<SVGSVGElement | null>) => {
  return d3
    .select(svgRef.current)
    .attr("width", "100%")
    .attr("height", "100%")
    .style("overflow", "visible");
};
const margin = { top: 10, right: 0, bottom: 10, left: 10 };
const labelOffsetX = 3;
const labelOffsetY = 4;

type ChartSvg = d3.Selection<SVGSVGElement | null, unknown, null, undefined>;

function measureLabel(
  svg: ChartSvg,
  label: string,
  fontSize: string | undefined,
  fontFamily: string | undefined
): number {
  const probe = svg
    .append("text")
    .style("font-variant-numeric", "tabular-nums")
    .text(label);
  if (fontSize) probe.attr("font-size", fontSize);
  if (fontFamily) probe.attr("font-family", fontFamily);
  const node = probe.node();
  let width = 0;
  try {
    if (node && typeof node.getComputedTextLength === "function") {
      width = node.getComputedTextLength();
    }
  } catch {
    width = 0;
  }
  probe.remove();
  return Number.isFinite(width) ? width : 0;
}

function appendSongStarts(
  svg: ChartSvg,
  songs: RuniflySong[],
  routeKilometres: number,
  width: number,
  height: number,
  lineColor: string,
  labelColor: string
) {
  if (!(width > 0) || !(height > 0)) return;

  const tick = svg.select<SVGTextElement>(".tick text").node();
  const tickStyle = tick ? window.getComputedStyle(tick) : null;
  const fontSize = tickStyle?.fontSize || undefined;
  const fontFamily = tickStyle?.fontFamily || undefined;
  const lines = songStartLines(
    songs.map((song, index) => ({
      kilometre: song.lapFrom,
      number: index + 1,
      key: song.key,
    })),
    routeKilometres,
    width,
    (label) => measureLabel(svg, label, fontSize, fontFamily)
  );
  if (lines.length === 0) return;

  const group = svg
    .append("g")
    .attr("class", "songStarts")
    .attr("transform", `translate(${margin.left},${margin.top})`)
    .style("pointer-events", "none");

  for (const line of lines) {
    group
      .append("line")
      .attr("class", "songStartLine")
      .attr("data-song-keys", line.keys.join("\n"))
      .attr("x1", line.x)
      .attr("x2", line.x)
      .attr("y1", 0)
      .attr("y2", height)
      .attr("stroke", lineColor)
      .attr("stroke-width", 1)
      .style("transition", "none");

    if (line.label === null) continue;
    const text = group
      .append("text")
      .attr("class", "songStartLabel")
      .attr("x", line.x + labelOffsetX)
      .attr("y", labelOffsetY)
      .attr("fill", labelColor)
      .attr("dominant-baseline", "text-before-edge")
      .style("font-variant-numeric", "tabular-nums")
      .style("transition", "none")
      .text(line.label);
    if (fontSize) text.attr("font-size", fontSize);
    if (fontFamily) text.attr("font-family", fontFamily);
  }
}

function paintSongStartLines(
  svg: ChartSvg,
  hoveredKey: string | undefined,
  active: string,
  rest: string
) {
  svg.selectAll<SVGLineElement, unknown>(".songStartLine").attr("stroke", function () {
    const keys = (this.getAttribute("data-song-keys") ?? "").split("\n");
    const hit = hoveredKey !== undefined && keys.includes(hoveredKey);
    return hit ? active : rest;
  });
}

function pointerPlotX(event: MouseEvent, node: SVGSVGElement): number {
  try {
    const point = d3.pointer(event, node);
    if (Number.isFinite(point[0])) return point[0] - margin.left;
  } catch {
    // Some SVG hosts omit matrixTransform; clientX still maps onto the plot.
  }
  return event.clientX - node.getBoundingClientRect().left - margin.left;
}

function songAtPointer(
  event: MouseEvent,
  node: SVGSVGElement,
  songs: RuniflySong[],
  routeKilometres: number,
  width: number
): RuniflySong | undefined {
  return songAtKilometre(
    songs,
    kilometreAtPlotX(pointerPlotX(event, node), routeKilometres, width)
  );
}

export const ElevationGraph: React.FC = () => {
  const { token } = useToken();
  const svgRef = useRef<SVGSVGElement>(null);
  const chartRef = useRef<HTMLElement>(null);
  const { hoveredSong, songs, sethoveredSong, jumpToSong } = usePlaylistContext();
  const { gpx } = useCourseContext();
  const chartData = useMemo(() => elevationSamples(gpx.points), [gpx]);
  const routeKilometres = courseKilometres(gpx.points);
  const [jumpAnnouncement, setJumpAnnouncement] = useState("");
  const [overSong, setOverSong] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);
  const songsRef = useRef(songs);
  const routeKilometresRef = useRef(routeKilometres);

  useEffect(() => {
    songsRef.current = songs;
    routeKilometresRef.current = routeKilometres;
  }, [routeKilometres, songs]);

  useEffect(() => {
    const node = chartRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setLayoutTick((tick) => tick + 1);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const { svg, xScale, height, yScale, width } = getChart(
      svgRef,
      routeKilometres,
      chartData
    );

    svg.selectAll("*").remove(); // This line removes all child elements of the SVG

    const g = svg
      .append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    const generateScaledArea = d3
      .area()
      .x((d) => kilometreX(d[0], routeKilometres, width))
      .y0(height)
      .y1((d) => yScale(d[1]))
      .curve(d3.curveMonotoneX);

    const chartDataTuples = chartData.map((d) => [d.kilometre, d.elevation]) as [
      number,
      number,
    ][];

    g.append("path")
      .datum(chartDataTuples)
      .attr("stroke", token.colorPrimary)
      .attr("stroke-width", 2)
      .attr("fill", token.colorPrimary + "50")
      .attr("d", () => generateScaledArea(chartDataTuples));

    const xAxis: d3.Axis<number | { valueOf(): number }> = d3
      .axisBottom(xScale)
      .tickFormat((d) =>
        Math.round(typeof d === "number" ? d : d.valueOf()).toString()
      )
      .tickValues(wholeKilometreTicks(routeKilometres));

    const yAxis = d3.axisLeft(yScale).ticks(7);
    g.append("g").call(xAxis).attr("transform", `translate(0,${height})`);
    g.append("g").call(yAxis);

    appendSongStarts(
      svg,
      songs,
      routeKilometres,
      width,
      height,
      token.colorTextTertiary,
      token.colorTextSecondary
    );
  }, [
    chartData,
    routeKilometres,
    songs,
    token.colorPrimary,
    token.colorTextSecondary,
    token.colorTextTertiary,
    layoutTick,
  ]);

  useEffect(() => {
    const { svg, width, height } = getChart(svgRef, routeKilometres, chartData);

    if (!svgRef.current) return;

    const paint = () =>
      paintSongStartLines(
        svg,
        hoveredSong?.key,
        token.colorText,
        token.colorTextTertiary
      );

    if (!hoveredSong) {
      // Hide the rectangle when the mouse is not over the graph
      d3.select(svgRef.current).select(".hoveredSongRect").attr("width", 0);

      // Hide the callout when the mouse is not over the graph
      d3.select(svgRef.current)
        .select(".hoveredCallout")
        .style("display", "none");

      paint();
      return;
    }

    // Hide the rectangle when the mouse is not over the graph
    d3.select(svgRef.current).select(".hoveredSongRect").remove();
    // Hide the callout when the mouse is not over the graph
    d3.select(svgRef.current).select(".hoveredCallout").remove();

    const from = kilometreX(hoveredSong.lapFrom, routeKilometres, width);
    const to = kilometreX(hoveredSong.lapTo, routeKilometres, width);
    const songRect = svg.insert("rect", ".songStarts").attr("class", "hoveredSongRect");
    const callout = svg.append("foreignObject").attr("class", "hoveredCallout");
    songRect
      .attr("x", margin.left + from)
      .attr("y", margin.top)
      .attr("width", to - from)
      .attr("height", height)
      .attr("fill", "rgba(0, 0, 0, 0.5)");

    callout
      .attr("x", margin.left + to + 10)
      .attr("y", margin.top)
      .attr("width", 200)
      .attr("height", 50)
      .html(
        `
              <div style="display: flex; align-items: center; width='100%' ">
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 512 512">
                  <path fill="${token.colorPrimary}" d="M256 80C149.9 80 62.4 159.4 49.6 262c9.4-3.8 19.6-6 30.4-6c26.5 0 48 21.5 48 48V432c0 26.5-21.5 48-48 48c-44.2 0-80-35.8-80-80V384 336 288C0 146.6 114.6 32 256 32s256 114.6 256 256v48 48 16c0 44.2-35.8 80-80 80c-26.5 0-48-21.5-48-48V304c0-26.5 21.5-48 48-48c10.8 0 21 2.1 30.4 6C449.6 159.4 362.1 80 256 80z"/>
                </svg>
                <span style="margin-left: 0.5rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%">${hoveredSong.name}</span>
              </div>
            `
      )
      .style("display", null);
    paint();
  }, [
    hoveredSong,
    token.colorPrimary,
    token.colorText,
    token.colorTextTertiary,
    routeKilometres,
    chartData,
    songs,
    layoutTick,
  ]);

  useEffect(() => {
    const node = svgRef.current;
    if (!node) return;

    const { width } = getChart(svgRef, routeKilometres, chartData);

    const onMouseMove = (event: MouseEvent) => {
      const newSong = songAtPointer(
        event,
        node,
        songsRef.current,
        routeKilometresRef.current,
        width
      );
      setOverSong(newSong !== undefined);
      if (newSong && newSong !== hoveredSong) {
        sethoveredSong(newSong);
      }
    };

    const onMouseOut = () => {
      setOverSong(false);
      sethoveredSong(undefined);
    };

    const announceJump = (song: RuniflySong) => {
      const index = songsRef.current.findIndex(
        (candidate) => candidate.key === song.key
      );
      setJumpAnnouncement(`Jumped to song ${index + 1}, ${song.name}`);
    };

    const jumpHoveredOr = (song: RuniflySong | undefined) => {
      if (!song) return;
      sethoveredSong(song);
      jumpToSong(song);
      announceJump(song);
    };

    const onClick = (event: MouseEvent) => {
      const song = songAtPointer(
        event,
        node,
        songsRef.current,
        routeKilometresRef.current,
        width
      );
      jumpHoveredOr(song);
    };

    node.addEventListener("mousemove", onMouseMove);
    node.addEventListener("mouseout", onMouseOut);
    node.addEventListener("click", onClick);
    return () => {
      node.removeEventListener("mousemove", onMouseMove);
      node.removeEventListener("mouseout", onMouseOut);
      node.removeEventListener("click", onClick);
    };
  }, [
    chartData,
    routeKilometres,
    hoveredSong,
    jumpToSong,
    sethoveredSong,
    songs,
    layoutTick,
  ]);

  const stepHoveredSong = (nextIndex: number) => {
    if (songs.length === 0) return;
    const clamped = Math.max(0, Math.min(songs.length - 1, nextIndex));
    sethoveredSong(songs[clamped]);
  };

  const onChartKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (songs.length === 0) return;
    const currentIndex = hoveredSong
      ? songs.findIndex((song) => song.key === hoveredSong.key)
      : -1;

    if (event.key === "ArrowRight") {
      event.preventDefault();
      stepHoveredSong(currentIndex < 0 ? 0 : currentIndex + 1);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepHoveredSong(currentIndex < 0 ? songs.length - 1 : currentIndex - 1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      stepHoveredSong(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      stepHoveredSong(songs.length - 1);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const song =
        currentIndex >= 0 ? songs[currentIndex] : songs[0];
      if (!song) return;
      sethoveredSong(song);
      jumpToSong(song);
      const index = songs.findIndex((candidate) => candidate.key === song.key);
      setJumpAnnouncement(`Jumped to song ${index + 1}, ${song.name}`);
      chartRef.current?.focus();
    }
  };

  return (
    <section
      ref={chartRef}
      className="elevation-chart"
      aria-label="Elevation chart song bands"
      tabIndex={songs.length > 0 ? 0 : undefined}
      onKeyDown={onChartKeyDown}
      style={{
        height: "100%",
        cursor: overSong ? "pointer" : "default",
        ["--chart-focus" as string]: token.colorPrimary,
      }}
    >
      <svg ref={svgRef} className="elevation-plot" />
      <div className="visually-hidden" aria-live="polite">
        {jumpAnnouncement}
      </div>
    </section>
  );
};

function getChart(
  svgRef: React.RefObject<SVGSVGElement | null>,
  routeKilometres: number,
  chartData: ElevationSample[]
) {
  const svg = setupSvg(svgRef);

  const svgNode = svg.node();
  const width =
    (svgNode?.getBoundingClientRect().width || 0) - margin.left - margin.right;
  const height =
    (svgNode?.getBoundingClientRect().height || 0) - margin.top - margin.bottom;

  const xScale = d3
    .scaleLinear()
    .domain([0, routeKilometres])
    .range([0, width]);

  const yScale = d3
    .scaleLinear()
    .domain([
      Math.min(0, d3.min(chartData, (d) => d.elevation) || 0),
      Math.max(100, d3.max(chartData, (d) => d.elevation) || 0),
    ])
    .range([height, 0]);
  return { svg, xScale, width, height, yScale };
}
