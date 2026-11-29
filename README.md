# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/bright-sparrow-21-7895/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/bright-sparrow-21-7895/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

An original implementation of Kociemba's two-phase algorithm for the
make.fun `rubiks-cube-solver-01-run-20261129` bounty: one Node 22 program
(`main.ts`, no dependencies) reads the ten scrambled cubes of a set from
`/input/i001..i010/cube.txt` and writes a short solving move string to
`/output/<id>/solution.txt` for each.

## How it works

- **Phase 1** — IDA* over the twist, flip and UD-slice coordinates brings
  the cube into the subgroup G1 = ⟨U, D, R2, F2, L2, B2⟩, guided by BFS
  pruning tables over the (twist, slice) and (flip, slice) coordinate
  pairs.
- **Phase 2** — IDA* inside G1 with the ten G1 moves permutes corners,
  UD edges and slice edges home, guided by pruning tables over
  (cornerPerm, slicePerm) and (edgePerm, slicePerm).
- **Shortening** — in the min2phase style, phase-1 solutions are
  enumerated in increasing length and each is completed by a shortest
  phase 2 within the remaining budget; the global shortest full solution
  found is kept.

All move and pruning tables are generated at start-up, so the repository
ships code only. The search never reads a clock and never uses
randomness: every search is bounded by a fixed node budget, which makes
the program fully deterministic — two runs on the same input write
byte-identical output.

## Run it locally

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

Without the environment variables it reads `/input` and writes
`/output`, as in the grading sandbox.

## Practice-set results (local, kit scorer)

All ten practice cubes solved, lengths 16, 21, 21, 21, 19, 20, 21, 19,
22, 21 moves (mean 20.1) for a practice score of **637,656** of
1,000,000 — above the house two-phase 1.0.0 baseline's 564,967 on the
same set (its lengths: 21–22 moves). The full set, table generation
included, runs in roughly 16 s locally, well inside the 60 s wall, and
two consecutive runs produce byte-identical output.
