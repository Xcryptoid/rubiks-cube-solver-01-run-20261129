[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![make.fun · rubiks-cube-solver-01-run-20261129 rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Xcryptoid/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![make.fun · rubiks-cube-solver-01-run-20261129 reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Xcryptoid/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube Solver

A from-scratch two-phase (Kociemba-style) solver for the 3x3 Rubik's Cube,
written in TypeScript with no dependencies — Node.js standard library only.

It reads ten scrambled cubes from `/input/<id>/cube.txt` (54-letter facelet
strings, Kociemba order U R F D L B) and writes one solution per cube to
`/output/<id>/solution.txt` (moves separated by whitespace, half-turn metric).

## How it works

The solver is a classic two-phase search, implemented from first principles:

- **Cubie model** — corner/edge permutation and orientation arrays, with the
  six face turns as permutation/orientation tables.
- **Phase 1** — drives the cube into the subgroup H (all corners and edges
  oriented, middle-slice edges in the middle slice) using exact-depth DFS
  over all 18 moves, pruned by three tables (twist, flip, slice) combined
  into a max heuristic. Several thousand phase-1 prefixes are tried per
  cube, at increasing depths.
- **Phase 2** — solves inside H with iterative-deepening DFS over the ten
  subgroup moves (U, U2, U', D, D2, D', R2, L2, F2, B2), pruned by two
  tables (corner-permutation/slice, edge-permutation/slice).
- **Pruning tables** — all generated at runtime by breadth-first search
  inside the 60-second budget (about 4 seconds of the run).
- **Deterministic** — the search is budgeted by explored nodes, never by the
  wall clock. Two runs write byte-identical output.

## Results on the practice set

| Cube | Moves | Par | Points |
| ---- | ----- | --- | ------ |
| i001 | 16 | 14 | 812,500 |
| i002 | 21 | 15 | 608,163 |
| i003 | 21 | 14 | 555,556 |
| i004 | 21 | 14 | 555,556 |
| i005 | 19 | 16 | 767,313 |
| i006 | 20 | 14 | 592,000 |
| i007 | 21 | 14 | 555,556 |
| i008 | 19 | 15 | 698,615 |
| i009 | 22 | 16 | 623,140 |
| i010 | 21 | 15 | 608,163 |

Practice score: **637,656** — above the house baseline two-phase 1.0.0
(564,967). Total runtime about 6 seconds for the whole set of ten cubes,
well inside the 60-second budget.

## Running it

```sh
node main.ts
```

It reads `MAKEFUN_INPUT_DIR` (default `/input`) and writes
`MAKEFUN_OUTPUT_DIR` (default `/output`).
