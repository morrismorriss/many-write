// A small emoji picker: search by name, the writer's recent emoji, then every
// emoji by group. It only hands the character back; the caller puts it where
// the cursor is.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EMOJI_GROUPS, searchEmoji } from "./emojiData";

const RECENT_KEY = "mw.emoji.recent";
const RECENT_MAX = 24;

/** Emoji the writer picked before, newest first. */
export function recentEmoji(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function remember(emoji: string) {
  const list = [emoji, ...recentEmoji().filter((x) => x !== emoji)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* no storage: recents just start empty next time */
  }
}

export function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>(recentEmoji);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const found = useMemo(() => searchEmoji(query), [query]);
  const groups = useMemo(
    () => EMOJI_GROUPS.map((g) => [g, found.filter((e) => e.g === g)] as const).filter(([, list]) => list.length),
    [found],
  );

  const pick = (emoji: string) => {
    remember(emoji);
    setRecent(recentEmoji());
    onPick(emoji);
  };

  return (
    <div
      className="menu emoji-picker"
      role="dialog"
      aria-label="Emoji"
      data-testid="emoji-picker"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        } else if (e.key === "Enter" && query.trim() && found.length) {
          e.preventDefault();
          pick(found[0].c);
        }
      }}
    >
      <div className="emoji-search">
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search emoji: heart, coffee, star…"
          aria-label="Search emoji"
          data-testid="emoji-search"
        />
      </div>
      <div className="emoji-scroll">
        {!query.trim() && recent.length > 0 && (
          <>
            <div className="emoji-group">Recent</div>
            <div className="emoji-grid">
              {recent.map((c) => (
                <button key={`recent-${c}`} className="emoji-item" onClick={() => pick(c)} title="Recent" data-testid="emoji-item">
                  {c}
                </button>
              ))}
            </div>
          </>
        )}
        {groups.map(([group, list]) => (
          <div key={group}>
            <div className="emoji-group">{group}</div>
            <div className="emoji-grid">
              {list.map((e) => (
                <button key={e.c} className="emoji-item" onClick={() => pick(e.c)} title={e.k} aria-label={e.k} data-testid="emoji-item">
                  {e.c}
                </button>
              ))}
            </div>
          </div>
        ))}
        {!found.length && <p className="muted small-text emoji-none">No emoji match “{query.trim()}”.</p>}
      </div>
    </div>
  );
}

/** Where the picker should open: a point on the screen, usually just under the caret. */
export interface EmojiPoint {
  top: number;
  left: number;
}

const PICKER_W = 296;
const PICKER_H = 340;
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
      if (e.key === "Escape") onClose();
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
      <EmojiPicker onPick={onPick} onClose={onClose} />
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
