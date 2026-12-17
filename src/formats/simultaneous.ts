// Simultaneous dialogue: two to six characters speaking at once, side by side.
//
// A row is a run of lines that share a column number (`sim`, 0 = leftmost).
// The cue that opens a column carries the number; its parentheticals, dialogue
// and lyrics carry the same number. Files write the extra columns with a
// trailing "^" on the cue, the way Fountain marks dual dialogue:
//
//   ANNA
//   I told you.
//
//   BEN ^
//   And I warned you.
//
//   CY ^
//   You never listen.
//
// Anything that is not a cue or a speaker's line (a direction, a heading, a
// transition) ends the row.

/** How many characters can speak at once. */
export const MAX_TOGETHER = 6;

/** The editor lays every line on this many grid columns, so 2–6 speakers split evenly. */
export const GRID_COLUMNS = 60;

export interface SimLine {
  type: string;
  sim?: number;
  /** The line's text, when the caller knows it: a name with nothing in it is not a speaker. */
  text?: string;
}

export const simOf = (line: SimLine) => Math.max(-1, line.sim ?? -1);

/** A cue with no name in it yet — a line left behind by a deletion, say. */
export const isBlankCue = (line: SimLine) => line.type === "character" && line.text !== undefined && line.text.trim() === "";

/** A cue's own lines: parentheticals, dialogue and lyrics. */
export function isSpeechType(type: string): boolean {
  return type === "parenthetical" || type === "dialogue" || type === "lyric";
}

export interface Group {
  start: number;
  end: number;
}

/** The speaker group around line `i`: its cue and the lines printed under it. */
export function speakerGroupAt(lines: SimLine[], i: number): Group | null {
  if (i < 0 || i >= lines.length) return null;
  let start = i;
  if (isSpeechType(lines[i].type)) {
    while (start > 0 && isSpeechType(lines[start].type)) start--;
  }
  if (lines[start]?.type !== "character") return null;
  let end = start + 1;
  while (end < lines.length && isSpeechType(lines[end].type)) end++;
  return { start, end };
}

export interface Row extends Group {
  /** Number of speakers in the row. */
  columns: number;
}

/**
 * The line that opens a row: a cue in the leftmost column that starts after another column.
 * Repeated cues in column zero continue the same column.
 */
export const opensRow = (lines: SimLine[], i: number) =>
  lines[i].type === "character" &&
  simOf(lines[i]) === 0 &&
  !isBlankCue(lines[i]) &&
  (i === 0 || simOf(lines[i - 1]) !== 0);

/** The simultaneous row holding line `i`, if it is in one. */
export function simRowAt(lines: SimLine[], i: number): Row | null {
  if (i < 0 || i >= lines.length || simOf(lines[i]) < 0) return null;
  let start = i;
  while (start > 0 && simOf(lines[start - 1]) >= 0 && !opensRow(lines, start)) start--;
  let end = i + 1;
  while (end < lines.length && simOf(lines[end]) >= 0 && !opensRow(lines, end)) end++;
  let columns = 0;
  for (let k = start; k < end; k++) columns = Math.max(columns, simOf(lines[k]) + 1);
  return { start, end, columns };
}

/**
 * The column a new speaker takes when it joins the row the group at `cueIndex`
 * is in; null when the row already has six. `first` is the group that becomes
 * column 0 when the row is being made for the first time.
 */
export function appendColumn(lines: SimLine[], cueIndex: number): { column: number; first: Group | null } | null {
  const group = speakerGroupAt(lines, cueIndex);
  if (!group) return null;
  const row = simRowAt(lines, group.start);
  const column = row ? row.columns : 1;
  if (column >= MAX_TOGETHER) return null;
  return { column, first: row ? null : group };
}

/**
 * Where a cue at `cueIndex` lands when it joins the speaker above: the new
 * column, and (for the first pairing) the group that becomes column 0.
 * null when there is no speaker directly above, or the row already has six.
 */
export function joinColumn(lines: SimLine[], cueIndex: number): { column: number; first: Group | null } | null {
  const above = speakerGroupAt(lines, cueIndex - 1);
  if (!above || above.end !== cueIndex) return null;
  return appendColumn(lines, above.start);
}

/**
 * The column numbers a document should have. Distinct column numbers are compacted from left
 * to right, while sequential cues assigned to the same column stay stacked in that column.
 */
export function normalizeSim(lines: SimLine[], held = -1): number[] {
  // `held` is the index of the cue Enter has just opened, while the cursor is on it: empty, it
  // stays in the column the writer is working in, so the name can be typed there. A cue at
  // column 0 would otherwise open a new row, so it is read as a side cue until it is named.
  const heldLine = held >= 0 && held < lines.length ? lines[held] : null;
  const pinned = heldLine && isBlankCue(heldLine) ? simOf(heldLine) : -1;
  const blank = (k: number) => k !== held && isBlankCue(lines[k]);
  // Only a cue or a speaker's own lines can stand in a row; anything else ends it.
  const rows = lines.map((l, k) => ({
    type: l.type,
    sim: l.type === "character" || isSpeechType(l.type) ? (k === held ? Math.max(1, simOf(l)) : simOf(l)) : -1,
  }));
  const out = rows.map((l) => l.sim);
  let i = 0;
  while (i < rows.length) {
    if (out[i] < 0) {
      i++;
      continue;
    }
    const row = simRowAt(rows, i)!;
    // Named cues form speaker groups; groups with the same column number stay stacked together.
    const columns: { sim: number; groups: Group[] }[] = [];
    for (let k = row.start; k < row.end; ) {
      if (rows[k].type !== "character" || (k === held && pinned >= 0) || blank(k)) {
        k++;
        continue;
      }
      let end = k + 1;
      while (end < row.end && (isSpeechType(rows[end].type) || blank(end) || (end === held && pinned >= 0))) end++;
      const sim = k === held && pinned >= 0 ? pinned : simOf(lines[k]);
      let column = columns.find((item) => item.sim === sim);
      if (!column) {
        column = { sim, groups: [] };
        columns.push(column);
      }
      column.groups.push({ start: k, end });
      k = end;
    }
    for (let k = row.start; k < row.end; k++) out[k] = -1;
    if (columns.length >= 2 || pinned >= 1) columns.forEach((column, index) => {
      for (const group of column.groups) {
        for (let k = group.start; k < group.end; k++) if (k !== held || pinned < 0) out[k] = index;
      }
    });
    // A held blank cue keeps the column it was opened in while the name is being typed.
    if (pinned >= 0) out[held] = pinned;
    i = row.end;
  }
  return out;
}

/**
 * Whether Enter at the end of the line at `i` opens the next speaker's cue in its own
 * column: the line is the last of its column, and the row has room for another speaker.
 * The new cue starts a new column in the row once it has a name.
 */
export function cueFollows(lines: SimLine[], i: number): boolean {
  if (i < 0 || i >= lines.length || !isSpeechType(lines[i].type)) return false;
  const row = simRowAt(lines, i);
  if (!row || row.columns >= MAX_TOGETHER) return false;
  const column = simOf(lines[i]);
  for (let k = i + 1; k < row.end; k++) if (simOf(lines[k]) === column) return false;
  return true;
}

export interface Cell {
  /** Grid row, from 1: every line gets its own, so a speaker's lines stack down its column. */
  row: number;
  /** Speaker column, or -1 for a line that spans the whole width. */
  col: number;
  /** Speakers in the row (1 for a full-width line). */
  cols: number;
}

/** Where each line sits in the editor's grid. */
export function gridCells(lines: SimLine[], held = -1): Cell[] {
  // The cue the cursor is on is read as a side cue, so a name typed in column 0 does not
  // split the row while it is being written.
  const rows = lines.map((l, k) => (k === held ? { ...l, sim: Math.max(1, simOf(l)) } : l));
  const cells: Cell[] = rows.map(() => ({ row: 0, col: -1, cols: 1 }));
  let row = 1;
  let i = 0;
  while (i < rows.length) {
    const r = simRowAt(rows, i);
    if (!r || r.columns < 2) {
      cells[i] = { row: row++, col: -1, cols: 1 };
      i++;
      continue;
    }
    // Each speaker starts at the top of the row and runs down its own column, so the row is as
    // tall as its longest column.
    const placed = new Map<number, number>();
    let height = 1;
    for (let k = r.start; k < r.end; k++) {
      // The cue being typed is drawn in its own column, not the one it is read as.
      const col = simOf(lines[k]);
      const down = placed.get(col) ?? 0;
      cells[k] = { row: row + down, col, cols: r.columns };
      placed.set(col, down + 1);
      height = Math.max(height, down + 1);
    }
    row += height;
    i = r.end;
  }
  return cells;
}

/** The CSS grid placement of a line, in the editor and in its decorations. */
export function gridStyle(cell: Cell): string {
  if (cell.col < 0) return `grid-column: 1 / -1; grid-row: ${cell.row};`;
  const span = GRID_COLUMNS / cell.cols;
  const start = Math.round(cell.col * span) + 1;
  return `grid-column: ${start} / span ${Math.round(span)}; grid-row: ${cell.row};`;
}
