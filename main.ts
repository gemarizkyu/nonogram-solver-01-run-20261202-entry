// SPDX-License-Identifier: MIT
// Nonogram solver — make.fun bounty "Build the best nonogram solver, 2 December 2026".
// Plain TypeScript (erasable syntax only), no dependencies, no model calls,
// no wall clock, no randomness: every run is deterministic. Budget is counted
// in line solves, never in seconds, so two executions write the same bytes.
//
// Strategy: exact line solving (forward/backward DP over each row and column)
// propagated to a fixed point, full probing of every unknown cell, then
// depth-first search branching on the most constrained line's placements.
// first so one hard puzzle cannot starve the rest, then the leftover budget
// for whatever is still unsolved.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Total work budget for the whole set, counted in line solves. The local
// practice run calibrates this: it must keep the slowest execution well
// inside the 60 s wall on the grader's slower sandbox (about 40k line solves
// a second here, so 750k is roughly 19 s locally).
const TOTAL_WORK = 750000;
// Pass-1 cap per puzzle, so the easy puzzles are all banked before any one
// hard puzzle can eat the budget; whatever is left goes to the smallest
// unsolved puzzle first in pass 2.
const PASS1_WORK = 60000;

// ---------------------------------------------------------------------------
// Puzzle parsing
// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

function cluesOfLine(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(cluesOfLine(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(cluesOfLine(col), cols[x])) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Exact line solving
// ---------------------------------------------------------------------------
// solveLine(line, clue, out, s): every placement of the blocks consistent
// with the partial line is weighed; cells every placement agrees on are
// written to `out`. Returns false when no placement fits (contradiction).
// Scratch buffers in `s` are reused across calls to avoid allocation churn.
function solveLine(line, clue, out, s) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const { fwd, bwd, emptyBefore, filledBefore, canEmpty, fillMark } = s;
  // The DP never writes fwd[j][0] (j >= 1) or bwd[j][L] (j < k), but reads
  // them; with scratch reused across calls they would go stale, so zero
  // them explicitly (a fresh array would read 0 there).
  for (let j = 1; j <= k; j++) fwd[j * W1] = 0;
  for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;

  // fwd[j * W1 + i]: blocks 0..j-1 fit in [0, i).
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const st = i - len;
      if (!ok && st >= 0 && noEmpty(st, i)) {
        if (j === 1) ok = fwd[st] === 1;
        else ok = st >= 1 && line[st - 1] !== FILLED && fwd[prev + st - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  // bwd[j * W2 + i]: blocks j..k-1 fit in [i, L).
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  for (let c = 0; c < L; c++) canEmpty[c] = 0;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  for (let i = 0; i <= L; i++) fillMark[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let st = 0; st + len <= L; st++) {
      if (!noEmpty(st, st + len)) continue;
      const e = st + len;
      const left = j === 0 ? fwd[st] === 1 : st >= 1 && line[st - 1] !== FILLED && fwd[j * W1 + st - 1] === 1;
      if (!left) continue;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[st]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canFill = run > 0;
    const canEmp = canEmpty[c] === 1;
    if (!canFill && !canEmp) return false;
    out[c] = canFill && canEmp ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Line placements: enumerate every placement of a line's blocks consistent
// with its partial cells, up to `cap`. A placement is an Int8Array of the
// line (FILLED where a block sits, EMPTY elsewhere). Returns {placements,
// capped}: capped is true when more than `cap` placements exist, in which
// case `placements` holds only the first `cap`.
function linePlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const placements = [];
  const cur = new Int8Array(L).fill(EMPTY);
  let capped = false;
  const minStart = new Array(k);
  let pos = 0;
  for (let j = 0; j < k; j++) {
    minStart[j] = pos;
    pos += clue[j] + 1;
  }
  const place = (j, from) => {
    if (capped) return;
    if (j === k) {
      for (let i = from; i < L; i++) if (line[i] === FILLED) return;
      placements.push(cur.slice());
      if (placements.length >= cap) capped = true;
      return;
    }
    const len = clue[j];
    let latest = L;
    for (let t = j; t < k; t++) latest -= clue[t] + (t > j ? 1 : 0);
    for (let s = Math.max(from, minStart[j]); s <= latest; s++) {
      // Gap cells before this block must hold no FILLED cell.
      let ok = true;
      for (let i = from; i < s; i++) {
        if (line[i] === FILLED) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      // The block's cells must hold no EMPTY cell.
      for (let i = s; i < s + len; i++) {
        if (line[i] === EMPTY) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      // The separator after the block must not be FILLED.
      if (j < k - 1 && s + len < L && line[s + len] === FILLED) continue;
      for (let i = s; i < s + len; i++) cur[i] = FILLED;
      place(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) cur[i] = EMPTY;
      if (capped) return;
      // A FILLED cell at s must be covered by this block; a later start
      // would leave it in the gap, so no later start can work.
      if (line[s] === FILLED) break;
    }
  };
  place(0, 0);
  return { placements, capped };
}

// ---------------------------------------------------------------------------
// Solver: propagation + full probing + DFS, work-count budgeted
// ---------------------------------------------------------------------------
class Solver {
  constructor(puzzle) {
    this.p = puzzle;
    this.W = puzzle.width;
    this.H = puzzle.height;
    const maxL = Math.max(this.W, this.H);
    let maxK = 0;
    for (const c of [...puzzle.rows, ...puzzle.cols]) maxK = Math.max(maxK, c.length);
    this.scratch = {
      fwd: new Uint8Array((maxK + 1) * (maxL + 1)),
      bwd: new Uint8Array((maxK + 1) * (maxL + 2)),
      emptyBefore: new Int32Array(maxL + 1),
      filledBefore: new Int32Array(maxL + 1),
      canEmpty: new Uint8Array(maxL),
      fillMark: new Int32Array(maxL + 1),
    };
    this.rowBuf = new Int8Array(this.W);
    this.rowOut = new Int8Array(this.W);
    this.colBuf = new Int8Array(this.H);
    this.colOut = new Int8Array(this.H);
    this.work = 0;
    this.workLimit = Infinity;
    // Set when a probe pass settles almost nothing: on loose puzzles
    // probing is wasted work, and dfs stops calling it.
    this.probeDead = false;
  }

  // Propagate to a fixed point on `grid` (in place). Returns
  // 'solved' | 'stuck' | 'contradiction' | 'over' (work limit hit).
  propagate(grid, dirtyRows, dirtyCols) {
    const { p, W, H } = this;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = grid[y * W + x];
          if (this.rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.workLimit) return 'over';
        if (!solveLine(this.rowBuf, p.rows[y], this.rowOut, this.scratch)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x];
            colDirty[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unknown = 0;
        for (let y = 0; y < H; y++) {
          this.colBuf[y] = grid[y * W + x];
          if (this.colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.workLimit) return 'over';
        if (!solveLine(this.colBuf, p.cols[x], this.colOut, this.scratch)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y];
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return verify(p, grid) ? 'solved' : 'contradiction';
  }

  // The line (row or column) with the fewest unknown cells, and its unknown
  // cells. Returns null when the grid is full.
  mostConstrained(grid) {
    const { W, H } = this;
    let best = null;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      const cells = [];
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) cells.push(y * W + x);
      if (cells.length > 0 && cells.length < bestCount) {
        bestCount = cells.length;
        best = { cells, isRow: true, index: y };
      }
    }
    for (let x = 0; x < W; x++) {
      const cells = [];
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) cells.push(y * W + x);
      if (cells.length > 0 && cells.length < bestCount) {
        bestCount = cells.length;
        best = { cells, isRow: false, index: x };
      }
    }
    return best;
  }

  // Trial: set one cell, propagate a copy. Returns the propagated copy and
  // its status.
  trial(grid, cell, value) {
    const g = grid.slice();
    g[cell] = value;
    const { W, H } = this;
    const dr = new Uint8Array(H);
    const dc = new Uint8Array(W);
    dr[(cell / W) | 0] = 1;
    dc[cell % W] = 1;
    const status = this.propagate(g, dr, dc);
    return { grid: g, status };
  }

  // Full probing: one pass over every unknown cell, trying it filled and
  // empty. A value that contradicts is ruled out (the other is set); cells
  // both trials agree on are set. Repeats while a pass moves something (at
  // most 3 passes). Also remembers the most informative trial cell
  // (bestBranch) for the caller to branch on. Returns 'solved' with the
  // solved grid, 'contradiction', 'stuck', or 'over'. Each trial propagates
  // from the single changed cell, so one trial is cheap; the pass is what
  // cracks puzzles whose line solving alone leaves almost everything
  // unknown.
  probe(grid) {
    this.bestBranch = null;
    let bestScore = -1;
    for (let round = 0; round < 3; round++) {
      const cells = [];
      for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) cells.push(i);
      if (cells.length === 0) return { status: 'stuck', grid };
      let moved = false;
      let settledPass = 0;
      const dr = new Uint8Array(this.H);
      const dc = new Uint8Array(this.W);
      for (const cell of cells) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.work > this.workLimit) return { status: 'over', grid };
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') return { status: 'solved', grid: a.grid };
        if (a.status === 'over') return { status: 'over', grid };
        const b = this.trial(grid, cell, EMPTY);
        if (b.status === 'solved') return { status: 'solved', grid: b.grid };
        if (b.status === 'over') return { status: 'over', grid };
        if (a.status === 'contradiction' && b.status === 'contradiction') {
          return { status: 'contradiction', grid };
        }
        // Most informative trial cell: the one whose weaker side still
        // settles the most cells.
        let settledA = 0;
        let settledB = 0;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN) settledA++;
          if (grid[i] === UNKNOWN && b.grid[i] !== UNKNOWN) settledB++;
        }
        const score = Math.min(settledA, settledB);
        if (score > bestScore) {
          bestScore = score;
          this.bestBranch = cell;
        }
        if (a.status === 'contradiction') {
          grid[cell] = EMPTY;
          dr[(cell / this.W) | 0] = 1;
          dc[cell % this.W] = 1;
          moved = true;
          settledPass++;
        } else if (b.status === 'contradiction') {
          grid[cell] = FILLED;
          dr[(cell / this.W) | 0] = 1;
          dc[cell % this.W] = 1;
          moved = true;
          settledPass++;
        } else {
          let changed = false;
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              grid[i] = a.grid[i];
              dr[(i / this.W) | 0] = 1;
              dc[i % this.W] = 1;
              changed = true;
              settledPass++;
            }
          }
          if (changed) moved = true;
        }
      }
      // A pass that settles almost nothing marks probing dead for this
      // puzzle: deeper nodes skip it and spend the budget branching.
      if (settledPass < Math.max(2, Math.floor(cells.length / 500))) this.probeDead = true;
      if (!moved) return { status: 'stuck', grid };
      const st = this.propagate(grid, dr, dc);
      if (st !== 'stuck') return { status: st, grid };
    }
    return { status: 'stuck', grid };
  }

  // Depth-first search from `grid` (owned by the caller at the root; every
  // branch works on its own copy). Returns a solved grid or null. Probing
  // runs at every node until a pass proves unproductive (probeDead), which
  // is what loose puzzles need: their probing settles almost nothing, so
  // the budget is better spent branching.
  dfs(grid, depth = 0) {
    if (this.work > this.workLimit) return null;
    let status = this.propagate(grid);
    if (status === 'solved') return grid;
    if (status === 'contradiction' || status === 'over') return null;
    if (!this.probeDead) {
      const pr = this.probe(grid);
      if (pr.status === 'solved') return pr.grid;
      if (pr.status === 'contradiction' || pr.status === 'over') return null;
    }
    const line = this.mostConstrained(grid);
    if (!line) return null;
    // Branch on a whole line's placements when there are few of them: each
    // branch settles the entire line at once, which cuts the tree far more
    // than branching on one cell.
    const len = line.isRow ? this.W : this.H;
    const lineCells = new Int8Array(len);
    if (line.isRow) {
      for (let x = 0; x < this.W; x++) lineCells[x] = grid[line.index * this.W + x];
    } else {
      for (let y = 0; y < this.H; y++) lineCells[y] = grid[y * this.W + line.index];
    }
    const clue = line.isRow ? this.p.rows[line.index] : this.p.cols[line.index];
    const { placements, capped } = linePlacements(lineCells, clue, 48);
    if (!capped && placements.length >= 2) {
      for (const pl of placements) {
        const g = grid.slice();
        if (line.isRow) {
          for (let x = 0; x < this.W; x++) g[line.index * this.W + x] = pl[x];
        } else {
          for (let y = 0; y < this.H; y++) g[y * this.W + line.index] = pl[y];
        }
        const r = this.dfs(g, depth + 1);
        if (r) return r;
        if (this.work > this.workLimit) return null;
      }
      return null;
    }
    // Otherwise branch on one cell: the most informative trial cell the
    // probe found, else the first unknown cell of the most constrained line.
    const cell = this.bestBranch !== null && this.bestBranch !== undefined && grid[this.bestBranch] === UNKNOWN
      ? this.bestBranch
      : line.cells[0];
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const r = this.dfs(g, depth + 1);
      if (r) return r;
      if (this.work > this.workLimit) return null;
    }
    return null;
  }

  // Solve with a work cap for this attempt. Returns {grid, solved}.
  solve(cap) {
    this.work = 0;
    this.workLimit = cap;
    const grid = new Int8Array(this.W * this.H);
    try {
      const solved = this.dfs(grid);
      if (solved) return { grid: solved, solved: true };
    } catch (e) {
      // A stack overflow on a pathological puzzle must not kill the run.
    }
    return { grid, solved: false };
  }
}

// ---------------------------------------------------------------------------
// Driver: one run over the whole set
// ---------------------------------------------------------------------------
function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const puzzles = ids.map((id) => ({
  id,
  puzzle: parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')),
}));
// Smallest first: bank the easy puzzles before the big ones.
puzzles.sort((a, b) => a.puzzle.width * a.puzzle.height - b.puzzle.width * b.puzzle.height);

const results = new Map();
let spent = 0;
// Pass 1: modest cap per puzzle.
for (const { id, puzzle } of puzzles) {
  const solver = new Solver(puzzle);
  const cap = Math.min(PASS1_WORK, TOTAL_WORK - spent);
  const { grid, solved } = solver.solve(cap);
  spent += solver.work;
  results.set(id, { grid, solved, puzzle });
}
// Pass 2: leftover budget for whatever is still unsolved, smallest first:
// the cheapest unsolved puzzle is the most likely to fall within what is left.
const unsolved = puzzles.filter(({ id }) => !results.get(id).solved);
unsolved.sort((a, b) => a.puzzle.width * a.puzzle.height - b.puzzle.width * b.puzzle.height);
for (const { id, puzzle } of unsolved) {
  if (spent >= TOTAL_WORK) break;
  const solver = new Solver(puzzle);
  const { grid, solved } = solver.solve(TOTAL_WORK - spent);
  spent += solver.work;
  if (solved) results.set(id, { grid, solved, puzzle });
}
// Any puzzle still unsolved is answered with its partial grid (unknowns as
// empty): a valid answer in the stated format, worth 0 but keeping `passed`.
for (const { id, puzzle } of puzzles) {
  const { grid } = results.get(id);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
