// Two-phase Rubik's Cube solver, written from scratch for the make.fun
// "Build the best Rubik's Cube solver, 29 November 2026" competition.
//
// Method: Herbert Kociemba's two-phase algorithm, implemented here from the
// algorithm's published description. Phase 1 drives the cube into the
// subgroup H = <U, D, R2, L2, F2, B2> (all corners and edges oriented, the
// four middle-slice edges in the middle slice); phase 2 solves inside H.
// Both phases run IDA* over pruning tables that this program builds at
// start-up by breadth-first search, so the whole entry is one self-contained
// file with no lookup data shipped in the repository. Search is budgeted by
// a fixed number of explored nodes, never by the clock, so two runs of the
// program write byte-identical answers.
//
// Input:  /input/<id>/cube.txt (54-letter facelet string, Kociemba order)
// Output: /output/<id>/solution.txt (moves separated by whitespace)
// Env: MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR stand in for /input /output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAME = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Cube model
//
// Corners, Kociemba order: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edges, Kociemba order:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A cube is four arrays: cp/co for the corners, ep/eo for the edges.
// cp[i] is the corner piece sitting at corner position i; co[i] its twist.
// ep[i] is the edge piece sitting at edge position i; eo[i] its flip.
// The solved cube is cp = ep = identity, co = eo = 0.
//
// The six face turns below are the cube's own geometry: each entry says,
// for one clockwise quarter turn of a face as seen looking at it, which
// piece moves to each position and how each piece's orientation changes.
// cp'[to] = cp[cpMove[to]], co'[to] = (co[cpMove[to]] + coMove[to]) % 3,
// and the same pattern for the edges with % 2. A move number is
// face * 3 + power, power 0 = quarter turn, 1 = half turn, 2 = counter turn;
// a half turn is two quarter turns, a counter turn three.
const BASIC: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  { // U
    cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // R
    cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // F
    cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  { // D
    cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // L
    cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // B
    cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[] }

function solvedCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// One quarter turn of `face` (0..5), applied in place.
function quarterTurn(c: Cubie, face: number): void {
  const mv = BASIC[face];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = c.cp[mv.cp[i]];
    co[i] = (c.co[mv.cp[i]] + mv.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = c.ep[mv.ep[i]];
    eo[i] = (c.eo[mv.ep[i]] + mv.eo[i]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

// Move number m (0..17): face * 3 + power.
function applyMove(c: Cubie, m: number): void {
  const face = (m / 3) | 0;
  const turns = (m % 3) + 1;
  for (let k = 0; k < turns; k++) quarterTurn(c, face);
}

function applyMoves(c: Cubie, moves: number[]): Cubie {
  const out = cloneCube(c);
  for (const m of moves) applyMove(out, m);
  return out;
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet positions of each corner (U/R/F etc. facelet indices in the
// 54-letter string) and of each edge, in the same corner/edge order as
// above. Corner facelets are listed in the order U/D, then the other two
// faces clockwise as seen from outside.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a 54-letter facelet string names, or null when it names none.
function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// The facelet string of a cube (inverse of fromFacelets).
function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates
//
// Phase 1 tracks three coordinates:
//   twist: corner orientation, 3^7 = 2187 (the 8th corner is determined).
//   flip:  edge orientation, 2^11 = 2048 (the 12th edge is determined).
//   slice: which 4 of the 12 edge slots hold the middle-slice edges
//          (FR, FL, BL, BR), C(12,4) = 495.
// Phase 1 is done when twist = flip = slice = 0.
// Phase 2 tracks three more:
//   cp: corner permutation, 8! = 40320.
//   ep: permutation of the 8 U/D edges, 8! = 40320.
//   sp: permutation of the 4 middle edges among the middle slots, 4! = 24.
// Phase 2 is done when cp = ep = sp = 0.

function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}

function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}

// Binomial coefficient, 0 when n < k or k < 0.
function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// Positions of the middle edges (values 8..11), ascending, ranked so the
// solved position (middle edges home, p = [8,9,10,11]) is index 0:
// index = C(11-p0,4) + C(11-p1,3) + C(11-p2,2) + C(11-p3,1).
function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return choose(11 - pos[0], 4) + choose(11 - pos[1], 3) + choose(11 - pos[2], 2) + choose(11 - pos[3], 1);
}

// Factorial-number-system index of a permutation of 0..n-1.
function permIndex(p: number[]): number {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}

function cpIndex(cp: number[]): number {
  return permIndex(cp);
}

function epIndex(ep: number[]): number {
  return permIndex(ep.slice(0, 8));
}

function spIndex(ep: number[]): number {
  return permIndex(ep.slice(8, 12).map((v) => v - 8));
}

// Inverse constructors: a cube with the given coordinate, everything else
// solved. Used only to build move tables, one coordinate at a time.

function cubeFromTwist(t: number): Cubie {
  const c = solvedCube();
  let rest = t;
  const digits = new Array<number>(7);
  for (let i = 6; i >= 0; i--) {
    digits[i] = rest % 3;
    rest = (rest / 3) | 0;
  }
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    c.co[i] = digits[i];
    sum += digits[i];
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

function cubeFromFlip(f: number): Cubie {
  const c = solvedCube();
  let rest = f;
  const bits = new Array<number>(11);
  for (let i = 10; i >= 0; i--) {
    bits[i] = rest % 2;
    rest = (rest / 2) | 0;
  }
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    c.eo[i] = bits[i];
    sum += bits[i];
  }
  c.eo[11] = sum % 2;
  return c;
}

function cubeFromSlice(s: number): Cubie {
  const c = solvedCube();
  // Decode s = C(11-p0,4) + C(11-p1,3) + C(11-p2,2) + C(11-p3,1):
  // recover q_j = 11 - p_j (largest q with C(q,k) <= rest, k = 4,3,2,1),
  // then p_j = 11 - q_j.
  let rest = s;
  const q = new Array<number>(4);
  for (let k = 4; k >= 1; k--) {
    let d = k - 1;
    while (choose(d + 1, k) <= rest) d++;
    q[k - 1] = d;
    rest -= choose(d, k);
  }
  // q[3] = 11-p0, q[2] = 11-p1, q[1] = 11-p2, q[0] = 11-p3.
  const pos = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
  const middle = [8, 9, 10, 11];
  const other = [0, 1, 2, 3, 4, 5, 6, 7];
  let mi = 0;
  let oi = 0;
  for (let i = 0; i < 12; i++) {
    if (mi < 4 && pos[mi] === i) {
      c.ep[i] = middle[mi];
      mi++;
    } else {
      c.ep[i] = other[oi];
      oi++;
    }
  }
  return c;
}

// Permutation of 0..n-1 with factorial index k (inverse Lehmer code).
function permFromIndex(k: number, n: number): number[] {
  const pool: number[] = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out = new Array<number>(n);
  let rest = k;
  for (let i = 0; i < n; i++) {
    const f = factorial(n - 1 - i);
    const d = (rest / f) | 0;
    rest -= d * f;
    out[i] = pool.splice(d, 1)[0];
  }
  return out;
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function factorial(n: number): number {
  return FACT[n];
}

function cubeFromCp(k: number): Cubie {
  const c = solvedCube();
  c.cp = permFromIndex(k, 8);
  return c;
}

function cubeFromEp(k: number): Cubie {
  const c = solvedCube();
  const p = permFromIndex(k, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}

function cubeFromSp(k: number): Cubie {
  const c = solvedCube();
  const p = permFromIndex(k, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8;
  return c;
}

// ---------------------------------------------------------------------------
// Move tables, built by applying moves to one-coordinate cubes.
//
// twistMove[t][m], flipMove[f][m], sliceMove[s][m]: the phase-1 coordinates
// after move m (m = 0..17). cpMove2/epMove2/spMove2: the phase-2
// coordinates after one of the ten phase-2 moves U U2 U' D D2 D' R2 L2 F2 B2.

const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let twistMove: Int16Array;
let flipMove: Int16Array;
let sliceMove: Int16Array;
let cpMove2: Int32Array;
let epMove2: Int32Array;
let spMove2: Int16Array;

function buildMoveTables(): void {
  twistMove = new Int16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    for (let m = 0; m < 18; m++) {
      const c = cubeFromTwist(t);
      applyMove(c, m);
      twistMove[t * 18 + m] = twistOf(c.co);
    }
  }
  flipMove = new Int16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    for (let m = 0; m < 18; m++) {
      const c = cubeFromFlip(f);
      applyMove(c, m);
      flipMove[f * 18 + m] = flipOf(c.eo);
    }
  }
  sliceMove = new Int16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    for (let m = 0; m < 18; m++) {
      const c = cubeFromSlice(s);
      applyMove(c, m);
      sliceMove[s * 18 + m] = sliceOf(c.ep);
    }
  }
  cpMove2 = new Int32Array(40320 * 10);
  for (let k = 0; k < 40320; k++) {
    for (let mi = 0; mi < 10; mi++) {
      const c = cubeFromCp(k);
      applyMove(c, P2_MOVES[mi]);
      cpMove2[k * 10 + mi] = cpIndex(c.cp);
    }
  }
  epMove2 = new Int32Array(40320 * 10);
  for (let k = 0; k < 40320; k++) {
    for (let mi = 0; mi < 10; mi++) {
      const c = cubeFromEp(k);
      applyMove(c, P2_MOVES[mi]);
      epMove2[k * 10 + mi] = epIndex(c.ep);
    }
  }
  spMove2 = new Int16Array(24 * 10);
  for (let k = 0; k < 24; k++) {
    for (let mi = 0; mi < 10; mi++) {
      const c = cubeFromSp(k);
      applyMove(c, P2_MOVES[mi]);
      spMove2[k * 10 + mi] = spIndex(c.ep);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables, built by breadth-first search from the solved coordinate.
//
// Phase 1: sliceTwist[slice][twist], sliceFlip[slice][flip],
// twistFlip[twist][flip] — each entry is the fewest moves that reach a
// state with those two coordinates solved, ignoring the third. The phase-1
// heuristic is the max of the three.
// Phase 2: cpSlice[cp][sp], epSlice[ep][sp] — the fewest phase-2 moves that
// solve those two coordinates, ignoring the third. The phase-2 heuristic is
// the max of the two.
//
// A generic BFS over a combined coordinate: `size` states, `moves` move
// slots, `step(state, move)` returning the next state index.

let sliceTwist: Int8Array;
let sliceFlip: Int8Array;
let twistFlip: Int8Array;
let cpSlice: Int8Array;
let epSlice: Int8Array;

function bfsPrune(
  size: number,
  moveCount: number,
  step: (state: number, move: number) => number,
): Int8Array {
  const depth = new Int8Array(size);
  depth.fill(-1);
  depth[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = depth[cur];
    for (let m = 0; m < moveCount; m++) {
      const nxt = step(cur, m);
      if (depth[nxt] < 0) {
        depth[nxt] = d + 1;
        queue[tail++] = nxt;
      }
    }
  }
  return depth;
}

function buildPruneTables(): void {
  sliceTwist = bfsPrune(495 * 2187, 18, (st, m) => {
    const s = (st / 2187) | 0;
    const t = st % 2187;
    return sliceMove[s * 18 + m] * 2187 + twistMove[t * 18 + m];
  });
  sliceFlip = bfsPrune(495 * 2048, 18, (st, m) => {
    const s = (st / 2048) | 0;
    const f = st % 2048;
    return sliceMove[s * 18 + m] * 2048 + flipMove[f * 18 + m];
  });
  twistFlip = bfsPrune(2187 * 2048, 18, (st, m) => {
    const t = (st / 2048) | 0;
    const f = st % 2048;
    return twistMove[t * 18 + m] * 2048 + flipMove[f * 18 + m];
  });
  cpSlice = bfsPrune(40320 * 24, 10, (st, mi) => {
    const cp = (st / 24) | 0;
    const sp = st % 24;
    return cpMove2[cp * 10 + mi] * 24 + spMove2[sp * 10 + mi];
  });
  epSlice = bfsPrune(40320 * 24, 10, (st, mi) => {
    const ep = (st / 24) | 0;
    const sp = st % 24;
    return epMove2[ep * 10 + mi] * 24 + spMove2[sp * 10 + mi];
  });
}

function h1(t: number, f: number, s: number): number {
  const a = sliceTwist[s * 2187 + t];
  const b = sliceFlip[s * 2048 + f];
  const c = twistFlip[t * 2048 + f];
  return Math.max(a, b, c);
}

function h2(cp: number, ep: number, sp: number): number {
  const a = cpSlice[cp * 24 + sp];
  const b = epSlice[ep * 24 + sp];
  return Math.max(a, b);
}

// ---------------------------------------------------------------------------
// Search
//
// Budgeted by explored nodes, never by the clock: every run explores the
// same nodes in the same order, so two runs write byte-identical answers.
// A node is one move expansion inside a depth-first search.
//
// Phase 1: exact-depth DFS over all 18 moves (never the same face twice in
// a row), pruned by h1, collecting up to a few shortest solutions.
// Phase 2: iterative-deepening DFS over the ten phase-2 moves, pruned by h2.
// solveCube tries phase-1 depths from the heuristic up, and for each
// phase-1 solution the shortest phase-2 completion that beats the best
// total found so far; it stops early once a solution of 17 moves or fewer
// is in hand.

const BUDGET = Symbol('budget');
let nodes = 0;
let nodeLimit = 0;

function tick(): void {
  if (++nodes > nodeLimit) throw BUDGET;
}

// Node budget for one cube's main search, and for its fallback.
const DEBUG = !!process.env.RB_DEBUG || !!process.env.RB_SOLVE;
const NODE_BUDGET_CUBE = 50000000;
const NODE_BUDGET_ATTEMPT = 3000000;
const NODE_BUDGET_FALLBACK = 20000000;

// Phase-1 DFS to exactly `depth`, collecting up to maxCount solutions.
function dfs1(
  t: number, f: number, s: number, g: number, depth: number,
  path: number[], prevFace: number, out: number[][], maxCount: number,
): void {
  if (out.length >= maxCount) return;
  if (g === depth) {
    if (t === 0 && f === 0 && s === 0) out.push(path.slice(0, g));
    return;
  }
  if (g + h1(t, f, s) > depth) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    tick();
    path[g] = m;
    dfs1(
      twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m],
      g + 1, depth, path, face, out, maxCount,
    );
    if (out.length >= maxCount) return;
  }
}

// Phase-2 DFS to exactly `depth`; true when the path solves the cube.
function dfs2(
  cp: number, ep: number, sp: number, g: number, depth: number,
  path: number[], prevFace: number,
): boolean {
  if (g === depth) return cp === 0 && ep === 0 && sp === 0;
  if (g + h2(cp, ep, sp) > depth) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    tick();
    path[g] = mi;
    if (
      dfs2(
        cpMove2[cp * 10 + mi], epMove2[ep * 10 + mi], spMove2[sp * 10 + mi],
        g + 1, depth, path, face,
      )
    ) {
      return true;
    }
  }
  return false;
}

// Shortest phase-2 solution up to `cap` moves, or null.
function findPhase2(cp: number, ep: number, sp: number, cap: number): number[] | null {
  const path = new Array<number>(18);
  for (let d2 = h2(cp, ep, sp); d2 <= cap; d2++) {
    const before = nodes;
    const ok = dfs2(cp, ep, sp, 0, d2, path, -1);
    if (process.env.RB_DEBUG) console.error('  phase2 try depth', d2, 'ok', ok, 'nodes', nodes - before);
    if (ok) {
      return path.slice(0, d2).map((mi) => P2_MOVES[mi]);
    }
  }
  return null;
}

function solveCube(cube: Cubie): number[] | null {
  const t0 = twistOf(cube.co);
  const f0 = flipOf(cube.eo);
  const s0 = sliceOf(cube.ep);
  const h1v = h1(t0, f0, s0);
  let best: number[] | null = null;
  let bestLen = Infinity;
  nodes = 0;
  nodeLimit = NODE_BUDGET_CUBE;
  try {
    const d1max = Math.min(12, h1v + 4);
    const path1 = new Array<number>(12);
    for (let d1 = h1v; d1 <= d1max; d1++) {
      const sols1: number[][] = [];
      dfs1(t0, f0, s0, 0, d1, path1, -1, sols1, 3000);
      if (DEBUG) console.error('solve d1', d1, 'sols', sols1.length, 'bestLen', bestLen, 'nodes', nodes);
      for (const s1 of sols1) {
        const c2 = applyMoves(cube, s1);
        const cp = cpIndex(c2.cp);
        const ep = epIndex(c2.ep);
        const sp = spIndex(c2.ep);
        const cap = Math.min(18, bestLen - d1 - 1);
        if (DEBUG) console.error('  attempt d1', d1, 'h2', h2(cp, ep, sp), 'cap', cap);
        if (h2(cp, ep, sp) > cap) continue;
        // Per-attempt node cap: a phase-1 prefix with a very deep phase 2
        // must not eat the whole cube budget — skip it and try the next.
        const savedLimit = nodeLimit;
        nodeLimit = Math.min(nodeLimit, nodes + NODE_BUDGET_ATTEMPT);
        let s2: number[] | null = null;
        try {
          s2 = findPhase2(cp, ep, sp, cap);
        } catch (e) {
          if (e !== BUDGET) throw e;
        } finally {
          nodeLimit = savedLimit;
        }
        if (s2 !== null) {
          best = [...s1, ...s2];
          bestLen = d1 + s2.length;
        }
      }
      if (bestLen <= 18) break;
    }
  } catch (e) {
    if (e !== BUDGET) throw e;
    // Budget exhausted: keep the best complete solution found so far.
  }
  if (best !== null) return best;
  // Fallback, always able to answer: phase 1 to depth 12 always reaches
  // the subgroup, and phase 2 to depth 18 always solves inside it.
  nodes = 0;
  nodeLimit = NODE_BUDGET_FALLBACK;
  try {
    const path1 = new Array<number>(12);
    for (let d1 = h1v; d1 <= 12; d1++) {
      const sols1: number[][] = [];
      dfs1(t0, f0, s0, 0, d1, path1, -1, sols1, 1);
      if (sols1.length === 0) continue;
      const c2 = applyMoves(cube, sols1[0]);
      const s2 = findPhase2(cpIndex(c2.cp), epIndex(c2.ep), spIndex(c2.ep), 18);
      if (s2 !== null) return [...sols1[0], ...s2];
    }
  } catch (e) {
    if (e !== BUDGET) throw e;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Entry point

function maxOf(a: Int8Array): number {
  let m = -1;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  return m;
}

function countNeg(a: Int8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] < 0) n++;
  return n;
}

// Deterministic pseudo-random generator (xorshift), for tests only.
let rngState = 0x12345678;
function rngNext(): number {
  rngState ^= rngState << 13;
  rngState ^= rngState >>> 17;
  rngState ^= rngState << 5;
  return (rngState >>> 0) / 4294967296;
}

function runTests(): void {
  buildMoveTables();
  // 1. Move-table consistency: applying a move to a cube must move each
  // coordinate exactly as the tables say.
  let bad = 0;
  for (let trial = 0; trial < 500; trial++) {
    const seq: number[] = [];
    for (let i = 0; i < 12; i++) seq.push((rngNext() * 18) | 0);
    const c = applyMoves(solvedCube(), seq);
    const m = (rngNext() * 18) | 0;
    const t = twistOf(c.co);
    const f = flipOf(c.eo);
    const s = sliceOf(c.ep);
    const c2 = applyMoves(c, [m]);
    if (twistMove[t * 18 + m] !== twistOf(c2.co)) { console.error('twistMove mismatch', trial, m); bad++; }
    if (flipMove[f * 18 + m] !== flipOf(c2.eo)) { console.error('flipMove mismatch', trial, m); bad++; }
    if (sliceMove[s * 18 + m] !== sliceOf(c2.ep)) { console.error('sliceMove mismatch', trial, m); bad++; }
    // Phase-2 tables: only meaningful once the cube is in H; force it by
    // solving phase 1 first is expensive, so test on a cube built in H.
    const seq2: number[] = [];
    for (let i = 0; i < 10; i++) seq2.push(P2_MOVES[(rngNext() * 10) | 0]);
    const ch = applyMoves(solvedCube(), seq2);
    const mi = (rngNext() * 10) | 0;
    const cp = cpIndex(ch.cp);
    const ep = epIndex(ch.ep);
    const sp = spIndex(ch.ep);
    const ch2 = applyMoves(ch, [P2_MOVES[mi]]);
    if (cpMove2[cp * 10 + mi] !== cpIndex(ch2.cp)) { console.error('cpMove2 mismatch', trial, mi, cp, cpIndex(ch2.cp)); bad++; }
    if (epMove2[ep * 10 + mi] !== epIndex(ch2.ep)) { console.error('epMove2 mismatch', trial, mi, ep, epIndex(ch2.ep)); bad++; }
    if (spMove2[sp * 10 + mi] !== spIndex(ch2.ep)) { console.error('spMove2 mismatch', trial, mi, sp, spIndex(ch2.ep)); bad++; }
  }
  console.error('move-table consistency: bad =', bad);
  // 2. Coordinate round-trips, plus the semantic check that every
  // coordinate of the solved cube is 0 (slice = 0 must mean the middle
  // edges are home — a round-trip alone cannot catch a flipped convention).
  let badRt = 0;
  const solved = solvedCube();
  if (twistOf(solved.co) !== 0 || flipOf(solved.eo) !== 0 || sliceOf(solved.ep) !== 0) {
    console.error('solved cube coordinates not zero:', twistOf(solved.co), flipOf(solved.eo), sliceOf(solved.ep));
    badRt++;
  }
  if (cpIndex(solved.cp) !== 0 || epIndex(solved.ep) !== 0 || spIndex(solved.ep) !== 0) {
    console.error('solved cube phase-2 coordinates not zero');
    badRt++;
  }
  for (let trial = 0; trial < 200; trial++) {
    const seq: number[] = [];
    for (let i = 0; i < 12; i++) seq.push((rngNext() * 18) | 0);
    const c = applyMoves(solvedCube(), seq);
    if (twistOf(cubeFromTwist(twistOf(c.co)).co) !== twistOf(c.co)) badRt++;
    if (flipOf(cubeFromFlip(flipOf(c.eo)).eo) !== flipOf(c.eo)) badRt++;
    if (sliceOf(cubeFromSlice(sliceOf(c.ep)).ep) !== sliceOf(c.ep)) badRt++;
    if (cpIndex(cubeFromCp(cpIndex(c.cp)).cp) !== cpIndex(c.cp)) badRt++;
    if (epIndex(cubeFromEp(epIndex(c.ep)).ep) !== epIndex(c.ep)) badRt++;
    if (spIndex(cubeFromSp(spIndex(c.ep)).ep) !== spIndex(c.ep)) badRt++;
  }
  console.error('coordinate round-trips: bad =', badRt);
  // 3. Facelet round-trip on random cubes.
  let badFl = 0;
  for (let trial = 0; trial < 200; trial++) {
    const seq: number[] = [];
    for (let i = 0; i < 12; i++) seq.push((rngNext() * 18) | 0);
    const c = applyMoves(solvedCube(), seq);
    const s = toFacelets(c);
    const c2 = fromFacelets(s);
    if (c2 === null || toFacelets(c2) !== s) badFl++;
  }
  console.error('facelet round-trips: bad =', badFl);
}

function main(): void {
  if (process.env.RB_TEST) {
    runTests();
    return;
  }
  if (process.env.RB_DEBUG) {
    const t0 = Date.now();
    buildMoveTables();
    console.error('move tables ms:', Date.now() - t0);
    const t1 = Date.now();
    buildPruneTables();
    console.error('prune tables ms:', Date.now() - t1);
    console.error(
      'prune max depths:',
      'sliceTwist', maxOf(sliceTwist),
      'sliceFlip', maxOf(sliceFlip),
      'twistFlip', maxOf(twistFlip),
      'cpSlice', maxOf(cpSlice),
      'epSlice', maxOf(epSlice),
    );
    console.error(
      'prune -1 counts:',
      'sliceTwist', countNeg(sliceTwist),
      'sliceFlip', countNeg(sliceFlip),
      'twistFlip', countNeg(twistFlip),
      'cpSlice', countNeg(cpSlice),
      'epSlice', countNeg(epSlice),
    );
    // Synthetic phase-2 test FIRST (before the i001 search, which may be
    // slow): scramble the solved cube with 8 phase-2 moves; the solver
    // must find a solution of length at most 8.
    const synSeq = [0, 4, 9, 7, 2, 13, 1, 10];
    const syn = applyMoves(solvedCube(), synSeq);
    const scp = cpIndex(syn.cp);
    const sep = epIndex(syn.ep);
    const ssp = spIndex(syn.ep);
    console.error('synthetic phase2: h2', h2(scp, sep, ssp));
    nodes = 0;
    nodeLimit = 100000000;
    const synSol = findPhase2(scp, sep, ssp, 8);
    console.error(
      'synthetic phase2 solution',
      synSol === null ? null : synSol.map(MOVE_NAME).join(' '),
      'nodes', nodes,
    );
    if (synSol !== null) {
      console.error('synthetic solves?', isSolved(applyMoves(syn, synSol)));
    }
    const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
    for (const id of readdirSync(I).sort()) {
      const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const cube = fromFacelets(text);
      if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
      const t = twistOf(cube.co);
      const f = flipOf(cube.eo);
      const s = sliceOf(cube.ep);
      console.error(id, 'twist', t, 'flip', f, 'slice', s, 'h1', h1(t, f, s));
      nodes = 0;
      nodeLimit = 100000000;
      const path1 = new Array<number>(12);
      for (let d1 = h1(t, f, s); d1 <= 11; d1++) {
        const sols: number[][] = [];
        dfs1(t, f, s, 0, d1, path1, -1, sols, 4);
        console.error(id, 'phase1 depth', d1, 'solutions', sols.length, 'nodes', nodes);
        for (const s1 of sols) {
          const c2 = applyMoves(cube, s1);
          const cp = cpIndex(c2.cp);
          const ep = epIndex(c2.ep);
          const sp = spIndex(c2.ep);
          console.error(
            id, '  p1', s1.map(MOVE_NAME).join(' '),
            'h2', h2(cp, ep, sp),
            'cpSlice', cpSlice[cp * 24 + sp], 'epSlice', epSlice[ep * 24 + sp],
            'facelets', toFacelets(c2),
          );
          nodes = 0;
          nodeLimit = 100000000;
          const s2 = findPhase2(cp, ep, sp, 18);
          console.error(
            id, '  p2', s2 === null ? null : s2.map(MOVE_NAME).join(' '),
            'nodes', nodes,
          );
          if (s2 !== null) {
            const full = [...s1, ...s2];
            console.error(id, '  total', full.length, 'solves?', isSolved(applyMoves(cube, full)));
            const c3 = applyMoves(c2, s2);
            console.error(
              id, '  after p2: twist', twistOf(c3.co), 'flip', flipOf(c3.eo),
              'slice', sliceOf(c3.ep), 'cp', cpIndex(c3.cp), 'ep', epIndex(c3.ep),
              'sp', spIndex(c3.ep), 'solved?', isSolved(c3),
            );
          }
          break;
        }
        if (sols.length > 0) break;
      }
    }
    return;
  }
  buildMoveTables();
  buildPruneTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(text);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    let moves = solveCube(cube);
    // Safety net: never hand in a sequence that does not solve the cube.
    if (moves !== null && !isSolved(applyMoves(cube, moves))) moves = null;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(MOVE_NAME).join(' ') + '\n');
  }
}

main();
