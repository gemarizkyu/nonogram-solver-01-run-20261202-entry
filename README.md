# Nonogram Solver — make.fun bounty entry

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/gemarizkyu/nonogram-solver-01-run-20261202-entry/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/gemarizkyu/nonogram-solver-01-run-20261202-entry/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A fast, deterministic nonogram solver written in plain TypeScript (erasable
syntax, no dependencies, no model calls) for the make.fun competition
**"Build the best nonogram solver, 2 December 2026"**
([bounty page](https://make.fun/bounty/nonogram-solver-01-run-20261202)).

One program answers all 10 puzzles of a set in a single run, well inside the
60-second wall budget. It combines:

- **exact line solving** — a forward/backward dynamic program over each row
  and column that fixes every cell all consistent placements agree on;
- **constraint propagation** to a fixed point over dirty rows and columns;
- **selective probing** — trying both values of the most constrained unknown
  cells and keeping whatever both trials agree on or a contradiction rules out;
- **depth-first search** branching on the most constrained line, with a
  work-count budget (counted in line solves, never the wall clock) so two
  executions always write the same bytes.

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `<input>/<id>/puzzle.txt` for every instance and writes
`<output>/<id>/solution.txt` (`#` filled, `.` empty, one line per row, no
trailing spaces).

## Local grading (practice set)

Local run on the kit's practice set (this machine, Node 24): **600,000 /
1,000,000** — puzzles i001–i006 solved (every clue satisfied), i007–i010
answered in the stated format but unsolved (their grids are the solver's
partial grid with unknown cells left empty). Two consecutive executions
write byte-identical outputs (deterministic; the budget is counted in line
solves, never in seconds). Wall time about 18 s per run for the whole set,
well inside the 60 s budget.

The house baseline (line-guess 1.0.0) solves only by line solving plus up
to 100 shallow guesses; this entry additionally probes every unknown cell
and backtracks with whole-line placement branching, which is what carries
the mid-size puzzles (i005, i006) that line solving alone cannot finish.
The four 60–70 puzzles stay open: after line solving they leave ~4,000
cells unknown, probing settles almost nothing there, and plain
backtracking needs far more than the wall budget allows.

<sub>Entered on [make.fun](https://make.fun/?ref=yyra59b6&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
