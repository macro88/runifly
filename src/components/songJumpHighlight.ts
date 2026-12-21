import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

export const JUMP_HOLD_MS = 1200;
export const JUMP_FADE_MS = 320;

export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

export function scrollSongRowIntoView(row: HTMLElement) {
  if (typeof row.scrollIntoView !== "function") return;
  row.scrollIntoView({
    block: "center",
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
}

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/"/g, '\\"');
}

export function useSongJumpHighlight(
  songJump: { key: string; nonce: number } | null,
  tableRef: RefObject<HTMLDivElement | null>
) {
  const holdTimerRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const [jumpHighlight, setJumpHighlight] = useState<{
    key: string;
    fading: boolean;
  } | null>(null);

  const clearJumpTimers = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  const clearJumpHighlight = useCallback(() => {
    clearJumpTimers();
    setJumpHighlight(null);
  }, [clearJumpTimers]);

  if (!songJump && jumpHighlight !== null) {
    setJumpHighlight(null);
  }

  useEffect(() => {
    const timers = { hold: 0, fade: 0 };
    const row =
      songJump && tableRef.current
        ? tableRef.current.querySelector(
            `tr[data-row-key="${cssEscape(songJump.key)}"]`
          )
        : null;

    if (!songJump) {
      clearJumpTimers();
    } else if (row instanceof HTMLElement) {
      clearJumpTimers();
      setJumpHighlight({ key: songJump.key, fading: false });
      scrollSongRowIntoView(row);

      const reduceMotion = prefersReducedMotion();
      timers.hold = window.setTimeout(() => {
        holdTimerRef.current = null;
        setJumpHighlight(
          reduceMotion ? null : { key: songJump.key, fading: true }
        );
      }, JUMP_HOLD_MS);
      holdTimerRef.current = timers.hold;
      if (!reduceMotion) {
        timers.fade = window.setTimeout(() => {
          fadeTimerRef.current = null;
          setJumpHighlight(null);
        }, JUMP_HOLD_MS + JUMP_FADE_MS);
        fadeTimerRef.current = timers.fade;
      }
    }

    return () => {
      window.clearTimeout(timers.hold);
      window.clearTimeout(timers.fade);
      if (holdTimerRef.current === timers.hold) holdTimerRef.current = null;
      if (fadeTimerRef.current === timers.fade) fadeTimerRef.current = null;
    };
  }, [clearJumpTimers, songJump, tableRef]);

  return { jumpHighlight, clearJumpHighlight };
}

export function songJumpRowClass(
  songKey: string,
  hoveredKey: string | undefined,
  jumpHighlight: { key: string; fading: boolean } | null
): string {
  return [
    songKey === hoveredKey ? "ant-table-row-hover" : "",
    jumpHighlight?.key === songKey ? "song-jump-highlight" : "",
    jumpHighlight?.key === songKey && jumpHighlight.fading
      ? "song-jump-fade"
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}
