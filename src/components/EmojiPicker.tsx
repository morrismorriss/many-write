// A small picker for emoji and for letters and signs: search by name, the writer's
// recent ones, then all of them by group. It only hands the character back; the
// caller puts it where the cursor is.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EMOJI_GROUPS, searchEmoji } from "./emojiData";
import { searchSymbols, SYMBOL_GROUPS } from "./symbolData";

export type PickerKind = "emoji" | "symbol";

const KINDS = {
  emoji: { tab: "Emoji", key: "mw.emoji.recent", groups: EMOJI_GROUPS as readonly string[], search: (q: string) => searchEmoji(q), hint: "Search emoji: heart, coffee, star…", none: "emoji" },
  symbol: { tab: "Symbols", key: "mw.symbol.recent", groups: SYMBOL_GROUPS as readonly string[], search: searchSymbols, hint: "Search symbols: alpha, n tilde, degree…", none: "symbols" },
};
const RECENT_MAX = 24;

/** What the writer picked before, newest first. */
export function recentEmoji(kind: PickerKind = "emoji"): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KINDS[kind].key) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function remember(kind: PickerKind, emoji: string) {
  const list = [emoji, ...recentEmoji(kind).filter((x) => x !== emoji)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(KINDS[kind].key, JSON.stringify(list));
  } catch {
    /* no storage: recents just start empty next time */
  }
}

/** Arrow keys move between the characters; up from the first row goes back to the search. */
function moveFocus(e: React.KeyboardEvent<HTMLDivElement>) {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(".emoji-item")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const inSearch = at < 0;
  if (!items.length || !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key) || (inSearch && e.key !== "ArrowDown")) return;
  e.preventDefault();
  let to: HTMLElement | undefined;
  if (inSearch) to = items[0];
  else if (e.key === "ArrowLeft") to = items[at - 1];
  else if (e.key === "ArrowRight") to = items[at + 1];
  else {
    // The nearest one in the next row, which may be in another group.
    const here = items[at].getBoundingClientRect();
    const rows = items.map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => (e.key === "ArrowDown" ? r.top > here.top + 2 : r.top < here.top - 2));
    const top = e.key === "ArrowDown" ? Math.min(...rows.map(({ r }) => r.top)) : Math.max(...rows.map(({ r }) => r.top));
    to = rows.filter(({ r }) => Math.abs(r.top - top) < 2).sort((a, b) => Math.abs(a.r.left - here.left) - Math.abs(b.r.left - here.left))[0]?.el;
    if (!to && e.key === "ArrowUp") to = e.currentTarget.querySelector("input") ?? undefined;
  }
  to?.focus();
}

export function EmojiPicker({ kind: first = "emoji", group: start, onPick, onClose }: { kind?: PickerKind; group?: string; onPick: (emoji: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState(first);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>(() => recentEmoji(first));
  const searchRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLDivElement>(null);
  const k = KINDS[kind];

  useEffect(() => {
    searchRef.current?.focus();
    const at = startRef.current;
    if (at?.parentElement) at.parentElement.scrollTop = at.offsetTop - at.parentElement.offsetTop;
  }, []);

  const found = useMemo(() => k.search(query), [k, query]);
  // Symbols found by name are listed closest first, not by group.
  const groups = useMemo(
    () => (kind === "symbol" && query.trim() ? [["Found", found] as const] : k.groups.map((g) => [g, found.filter((e) => e.g === g)] as const)).filter(([, list]) => list.length),
    [kind, k, query, found],
  );

  const pick = (emoji: string) => {
    remember(kind, emoji);
    setRecent(recentEmoji(kind));
    onPick(emoji);
  };

  return (
    <div
      className="menu emoji-picker"
      role="dialog"
      aria-label={k.tab}
      data-testid="emoji-picker"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        } else if (e.key === "Enter" && e.target === searchRef.current && query.trim() && found.length) {
          e.preventDefault();
          pick(found[0].c);
        } else moveFocus(e);
      }}
    >
      <div className="emoji-search">
        <div className="segmented">
          {(Object.keys(KINDS) as PickerKind[]).map((id) => (
            <button
              type="button"
              key={id}
              className={id === kind ? "on" : ""}
              aria-pressed={id === kind}
              data-testid={`picker-${id}`}
              onClick={() => {
                setKind(id);
                setRecent(recentEmoji(id));
                searchRef.current?.focus();
              }}
            >
              {KINDS[id].tab}
            </button>
          ))}
        </div>
        <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={k.hint} aria-label={`Search ${k.none}`} data-testid="emoji-search" />
      </div>
      <div className="emoji-scroll">
        {!query.trim() && recent.length > 0 && (
          <div>
            <div className="emoji-group">Recent</div>
            <div className="emoji-grid">
              {recent.map((c) => (
                <button type="button" key={`recent-${c}`} className="emoji-item" onClick={() => pick(c)} title="Recent" data-testid="emoji-item">
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}
        {groups.map(([group, list]) => (
          <div key={group} ref={group === start ? startRef : undefined}>
            <div className="emoji-group">{group}</div>
            <div className="emoji-grid">
              {list.map((e) => (
                <button type="button" key={e.c} className="emoji-item" onClick={() => pick(e.c)} title={e.k} aria-label={e.k} data-testid="emoji-item">
                  {e.c}
                </button>
              ))}
            </div>
          </div>
        ))}
        {!found.length && <p className="muted small-text emoji-none">No {k.none} match “{query.trim()}”.</p>}
      </div>
    </div>
  );
}

/** Where the picker should open: a point on the screen, usually just under the caret. */
export interface EmojiPoint {
  top: number;
  left: number;
  /** Which half of the picker to show first, and the group to go to. */
  kind?: PickerKind;
  group?: string;
}

const PICKER_W = 296;
const PICKER_H = 376;
const EDGE = 8;

/**
 * The picker drawn over the whole window at a point on the screen, so it opens
 * where the writer is typing (or just under the button that asked for it).
 * It closes on Escape or a click outside it.
 */
export function EmojiPopover({ at, onPick, onClose }: { at: EmojiPoint; onPick: (emoji: string) => void; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<EmojiPoint>(() => place(at));

  // eslint-disable-next-line react-hooks/set-state-in-effect -- moves with its point before it is painted
  useLayoutEffect(() => setPos(place(at)), [at]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // only the picker closes, not a dialog under it
      onClose();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  return createPortal(
    <div ref={panel} style={{ position: "fixed", top: pos.top, left: pos.left, zIndex: 95 }}>
      <EmojiPicker kind={at.kind} group={at.group} onPick={onPick} onClose={onClose} />
    </div>,
    document.body,
  );
}

/** Keep the picker inside the window. */
export function place(at: EmojiPoint, width = PICKER_W, height = PICKER_H): EmojiPoint {
  const vw = typeof window === "undefined" ? width + 2 * EDGE : window.innerWidth;
  const vh = typeof window === "undefined" ? height + 2 * EDGE : window.innerHeight;
  const left = Math.max(EDGE, Math.min(at.left, vw - width - EDGE));
  const top = at.top + height > vh - EDGE ? Math.max(EDGE, at.top - height - 28) : at.top;
  return { top, left };
}
