// rubiks-cube-solver: an original two-phase solver for the make.fun
// rubiks-cube-solver-01-run-20261129 bounty.
//
// Algorithm (Kociemba's two-phase method, implemented here from scratch):
//   Phase 1 searches (IDA*) in the full move set for a sequence that brings
//   the cube into the subgroup G1 = <U, D, R2, F2, L2, B2>: all corners and
//   edges oriented and the four middle-slice edges inside the slice. It is
//   guided by two BFS pruning tables over the coordinate pairs
//   (twist, slice) and (flip, slice).
//   Phase 2 searches inside G1 with the ten G1 moves for a sequence that
//   permutes everything home, guided by pruning tables over
//   (cornerPerm, slicePerm) and (edgePerm, slicePerm).
//   Following the min2phase strategy, phase-1 solutions are enumerated in
//   increasing length and each is completed by a shortest phase 2 within
//   the remaining budget, keeping the global shortest full solution.
//
// Determinism: the program never reads a clock and never uses randomness.
// Every search is cut off by fixed node counters, so two runs on the same
// input write byte-identical output. All tables are generated at start-up
// (the repository ships code only, well under the 1 MiB limit).
//
// Cube model: cubies cp/co (8 corners) and ep/eo (12 edges), corners ordered
// URF UFL ULB UBR DFR DLF DBL DRB and edges UR UF UL UB DR DF DL DB FR FL BL
// BR, exactly as the competition's subject definition (kit
// generator/subject/cube.mjs) fixes the 54-facelet string and the 18 moves.
// Move numbers are face * 3 + power (0 quarter, 1 half, 2 counter-quarter),
// faces in the order U R F D L B.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubies --

// The six clockwise quarter turns as cubie permutations / orientation deltas
// (the subject's move definition).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// MOVES[m] is the cubie transformation of move m (face m/3, power m%3).
const MOVES = [];
for (let face = 0; face < 6; face++) {
  let cur = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let p = 0; p < 3; p++) {
    cur = multiply(cur, BASIC[face]);
    MOVES.push(cur);
  }
}

/** a followed by b, in the subject's multiply convention. */
function multiply(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

function applyMove(c, m) { return multiply(c, MOVES[m]); }

// Facelet layout of the subject: index of facelet n (1-based) of a face.
const FIDX = (face, n) => 9 * 'URFDLB'.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [FIDX('U', 9), FIDX('R', 1), FIDX('F', 3)], [FIDX('U', 7), FIDX('F', 1), FIDX('L', 3)],
  [FIDX('U', 1), FIDX('L', 1), FIDX('B', 3)], [FIDX('U', 3), FIDX('B', 1), FIDX('R', 3)],
  [FIDX('D', 3), FIDX('F', 9), FIDX('R', 7)], [FIDX('D', 1), FIDX('L', 9), FIDX('F', 7)],
  [FIDX('D', 7), FIDX('B', 9), FIDX('L', 7)], [FIDX('D', 9), FIDX('R', 9), FIDX('B', 7)],
];
const EDGE_FACELET = [
  [FIDX('U', 6), FIDX('R', 2)], [FIDX('U', 8), FIDX('F', 2)], [FIDX('U', 4), FIDX('L', 2)], [FIDX('U', 2), FIDX('B', 2)],
  [FIDX('D', 6), FIDX('R', 8)], [FIDX('D', 2), FIDX('F', 8)], [FIDX('D', 4), FIDX('L', 8)], [FIDX('D', 8), FIDX('B', 8)],
  [FIDX('F', 6), FIDX('R', 4)], [FIDX('F', 4), FIDX('L', 6)], [FIDX('B', 6), FIDX('L', 4)], [FIDX('B', 4), FIDX('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Parse a 54-facelet string into cubie form (the subject's convention). */
function fromFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ------------------------------------------------------------ coordinates --

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const Cnk = (n, k) => (k < 0 || k > n ? 0 : FACT[n] / (FACT[k] * FACT[n - k]));

function getTwist(c) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function setTwist(c, t) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; sum += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
}
function getFlip(c) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i]; return f; }
function setFlip(c, f) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = f % 2; sum += c.eo[i]; f = (f / 2) | 0; }
  c.eo[11] = (2 - (sum % 2)) % 2;
}
/** Combination rank of the four slice-edge positions (edges 8..11),
 *  complemented so the solved cube (slice edges home) has coordinate 0. */
function getSlice(c) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  let r = 0;
  for (let k = 0; k < 4; k++) r += Cnk(pos[k], k + 1);
  return N_SLICE - 1 - r;
}
function setSlice(c, coord) {
  const pos = [];
  let left = N_SLICE - 1 - coord;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (Cnk(p + 1, k + 1) <= left) p++;
    pos.push(p); left -= Cnk(p, k + 1);
  }
  pos.reverse();
  const inSlice = new Array(12).fill(false);
  for (const p of pos) inSlice[p] = true;
  let s = 8, o = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = inSlice[i] ? s++ : o++;
}
/** Factorial (Lehmer) rank of a permutation array. */
function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length - 1; i++) {
    let cnt = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) cnt++;
    r += cnt * FACT[p.length - 1 - i];
  }
  return r;
}
function permUnrank(r, n) {
  const avail = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (r / f) | 0;
    r -= k * f;
    p[i] = avail.splice(k, 1)[0];
  }
  return p;
}
const getCornerPerm = (c) => permRank(c.cp);
const getEdgePerm = (c) => permRank(c.ep.slice(0, 8)); // UD edges, valid in G1
const getSlicePerm = (c) => permRank(c.ep.slice(8, 12).map((x) => x - 8));

// ------------------------------------------------------------- move tables --

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_PERM = 40320, N_SPERM = 24;
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2

function blankCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

let twistMove, flipMove, sliceMove, cornerMove, edgeMove, slicePermMove;
let tsPrune, fsPrune, csPrune, esPrune;

function buildMoveTables() {
  twistMove = new Uint16Array(N_TWIST * 18);
  flipMove = new Uint16Array(N_FLIP * 18);
  sliceMove = new Uint16Array(N_SLICE * 18);
  for (let t = 0; t < N_TWIST; t++) {
    const c = blankCube(); setTwist(c, t);
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = getTwist(applyMove(c, m));
  }
  for (let f = 0; f < N_FLIP; f++) {
    const c = blankCube(); setFlip(c, f);
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = getFlip(applyMove(c, m));
  }
  for (let s = 0; s < N_SLICE; s++) {
    const c = blankCube(); setSlice(c, s);
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = getSlice(applyMove(c, m));
  }
  cornerMove = new Uint16Array(N_PERM * 18);
  edgeMove = new Uint16Array(N_PERM * 18);
  slicePermMove = new Uint16Array(N_SPERM * 18);
  for (let p = 0; p < N_PERM; p++) {
    const perm = permUnrank(p, 8);
    const cc = blankCube(); cc.cp = perm.slice();
    const ec = blankCube(); ec.ep = [...perm, 8, 9, 10, 11];
    for (const m of P2_MOVES) {
      cornerMove[p * 18 + m] = getCornerPerm(applyMove(cc, m));
      edgeMove[p * 18 + m] = getEdgePerm(applyMove(ec, m));
    }
  }
  for (let p = 0; p < N_SPERM; p++) {
    const perm = permUnrank(p, 4);
    const c = blankCube(); c.ep = [0, 1, 2, 3, 4, 5, 6, 7, ...perm.map((x) => x + 8)];
    for (const m of P2_MOVES) slicePermMove[p * 18 + m] = getSlicePerm(applyMove(c, m));
  }
}

/** BFS distance table over a pair coordinate (a * nb + b). */
function buildPrune(na, nb, moveA, moveB, moves) {
  const table = new Uint8Array(na * nb).fill(255);
  table[0] = 0;
  const queue = new Int32Array(na * nb);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  let depth = 0, filled = 1;
  const total = na * nb;
  while (head < tail) {
    const layerEnd = tail;
    depth++;
    while (head < layerEnd) {
      const cur = queue[head++];
      const a = (cur / nb) | 0, b = cur % nb;
      for (const m of moves) {
        const nxt = moveA[a * 18 + m] * nb + moveB[b * 18 + m];
        if (table[nxt] === 255) {
          table[nxt] = depth;
          queue[tail++] = nxt;
          if (++filled === total) return table;
        }
      }
    }
  }
  return table;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
function buildPruneTables() {
  tsPrune = buildPrune(N_TWIST, N_SLICE, twistMove, sliceMove, ALL_MOVES);
  fsPrune = buildPrune(N_FLIP, N_SLICE, flipMove, sliceMove, ALL_MOVES);
  csPrune = buildPrune(N_PERM, N_SPERM, cornerMove, slicePermMove, P2_MOVES);
  esPrune = buildPrune(N_PERM, N_SPERM, edgeMove, slicePermMove, P2_MOVES);
}

// ----------------------------------------------------------------- search --

// Face helpers for move-sequence pruning: faces 0..5 = U R F D L B; opposite
// pairs are (U,D), (R,L), (F,B); the canonical order inside a pair is the
// even face first, so a commuting opposite pair is only generated in one
// order, and an X Y X pattern with Y opposite X (which collapses to a
// shorter form) is never generated.
const faceOf = (m) => (m / 3) | 0;
const isOpp = (a, b) => (a + 3) % 6 === b;

/** Fixed per-cube work budget (recursive calls), the determinism guard.
 *  Tuned so the whole 10-cube set, table generation included, finishes
 *  far inside the 60 s wall on one CPU. */
const NODE_BUDGET = 4000000;
let nodesLeft = 0;

let bestLen = 0;
let bestMoves = null;
const p1Path = new Array(24);
const p2Path = new Array(24);

/**
 * Phase-2 IDA* over the coordinates of a G1 state: finds a solution of
 * exactly `depth` G1 moves, if one exists within the remaining node
 * budget. On success p2Path[0..depth) holds the moves.
 */
function searchPhase2(corn, edge, sperm, depth, prevFace, len) {
  if (nodesLeft-- <= 0) return false;
  if (depth === 0) return corn === 0 && edge === 0 && sperm === 0;
  const h = Math.max(csPrune[corn * N_SPERM + sperm], esPrune[edge * N_SPERM + sperm]);
  if (h > depth) return false;
  for (const m of P2_MOVES) {
    const f = faceOf(m);
    if (f === prevFace) continue;
    if (prevFace >= 0 && isOpp(f, prevFace) && f < prevFace) continue;
    p2Path[len] = m;
    if (searchPhase2(cornerMove[corn * 18 + m], edgeMove[edge * 18 + m], slicePermMove[sperm * 18 + m], depth - 1, f, len + 1)) return true;
  }
  return false;
}

/** Try to complete the current phase-1 prefix (length `p1Len`) into a full
 *  solution shorter than bestLen. `st` is the cubie state after the prefix. */
function tryComplete(st, p1Len) {
  const corn = getCornerPerm(st), edge = getEdgePerm(st), sperm = getSlicePerm(st);
  const h2 = Math.max(csPrune[corn * N_SPERM + sperm], esPrune[edge * N_SPERM + sperm]);
  for (let d2 = h2; p1Len + d2 < bestLen; d2++) {
    if (searchPhase2(corn, edge, sperm, d2, p1Len > 0 ? faceOf(p1Path[p1Len - 1]) : -1, 0)) {
      bestLen = p1Len + d2;
      bestMoves = [...p1Path.slice(0, p1Len), ...p2Path.slice(0, d2)];
      return;
    }
    if (nodesLeft <= 0) return;
  }
}

/**
 * Phase-1 IDA* enumeration: visits every phase-1 sequence of exactly
 * `depth` moves (subject to the sequence pruning above). The recursion
 * carries coordinates only (no cubie allocation per node); when a
 * sequence reaches G1, the cubie state is rebuilt once from the move
 * list and handed to tryComplete.
 */
let rootCube = null;
function searchPhase1(twist, flip, slice, depth, prevFace, prevPrevFace, len) {
  if (nodesLeft-- <= 0) return;
  if (depth === 0) {
    if (twist === 0 && flip === 0 && slice === 0) {
      let st = rootCube;
      for (let i = 0; i < len; i++) st = applyMove(st, p1Path[i]);
      tryComplete(st, len);
    }
    return;
  }
  const h = Math.max(tsPrune[twist * N_SLICE + slice], fsPrune[flip * N_SLICE + slice]);
  if (h > depth) return;
  const tRow = twist * 18, fRow = flip * 18, sRow = slice * 18;
  for (let m = 0; m < 18; m++) {
    const f = faceOf(m);
    if (f === prevFace) continue;
    if (prevFace >= 0 && isOpp(f, prevFace) && f < prevFace) continue;
    if (f === prevPrevFace && prevFace >= 0 && isOpp(f, prevFace)) continue;
    p1Path[len] = m;
    searchPhase1(
      twistMove[tRow + m], flipMove[fRow + m], sliceMove[sRow + m],
      depth - 1, f, prevFace, len + 1,
    );
    if (nodesLeft <= 0) return;
  }
}

/** Solve one cube: shortest solution found within the fixed node budget. */
function solve(cube) {
  nodesLeft = NODE_BUDGET;
  bestLen = 23; // accept only solutions of at most 22 moves
  bestMoves = null;
  const twist = getTwist(cube), flip = getFlip(cube), slice = getSlice(cube);
  const h1 = Math.max(tsPrune[twist * N_SLICE + slice], fsPrune[flip * N_SLICE + slice]);
  rootCube = cube;
  for (let d1 = h1; d1 < bestLen && nodesLeft > 0; d1++) {
    searchPhase1(twist, flip, slice, d1, -1, -1, 0);
  }
  return bestMoves;
}

// -------------------------------------------------------------------- main --

const MOVE_NAME = (m) => 'URFDLB'[faceOf(m)] + ['', '2', "'"][m % 3];

buildMoveTables();
buildPruneTables();

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  const moves = solve(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(MOVE_NAME).join(' ') + '\n');
}
