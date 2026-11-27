// Fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly makefun-diff 1.0.0's diffPatch({ old, new }):
// lines cut after every "\n" ("\r" is part of its line, a last line with no
// "\n" is a line too), lines equal only when the same code units, common
// prefix then common suffix, then Myers's greedy search with make.fun's
// tie-break (deletion wins when deletion and insertion reach the same point
// into the old text), no edge pruning, snakes over every run of equal lines,
// first path to reach both ends wins; patch "makefun-diff/1 old=N new=M
// hunks=H deleted=D inserted=I", hunks "@ os ol ns nl" with up to 3 kept
// lines before and after each change run, runs at most 6 kept lines apart
// sharing a hunk, deletions before insertions, a line with no trailing
// newline written with one and followed by "%".
//
// Speed: lines are interned to integer ids once (Map<string, number>), so
// the search compares ints, not strings. The search keeps one Int32Array of
// furthest-x per diagonal per d (the classic V arrays, -1 for unreachable),
// with the reference's exact candidate bounds (a deletion only when its x
// stays inside the old text, an insertion only when its y stays inside the
// new one) and tie-break, then backtracks the first reaching path from the
// stored arrays. No object is allocated per diagonal per d, unlike the
// reference, which builds a linked path object for every one.

const KEEP = 0;
const DEL = 1;
const INS = 2;
const CONTEXT = 3;
const FORMAT = 'makefun-diff/1';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function splitLines(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) break;
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/**
 * The edit runs of the middle slices A[a0..a1) into B[b0..b1), as
 * [kind, count] pairs (kind 0 keep, 1 delete, 2 insert), in order.
 * Implements the header's rule exactly: d ascending, k ascending from -d,
 * deletion on a tie, candidates bounded to their text's end, snake over
 * every run of equal lines, first path to reach both ends wins.
 */
function myersRuns(A, B, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0) return m === 0 ? [] : [[INS, m]];
  if (m === 0) return [[DEL, n]];

  // V arrays store x+1 (0 = unreachable): fresh Int32Arrays are zero-filled,
  // so no fill pass is needed.
  const Vs = [];
  let V0 = new Int32Array(1);
  let x = 0;
  while (x < n && x < m && A[a0 + x] === B[b0 + x]) x++;
  V0[0] = x + 1;
  Vs.push(V0);
  let D = 0;
  let K = 0;
  let done = x >= n && x >= m;
  if (!done) {
    const Av = A;
    const Bv = B;
    outer: for (let d = 1; d <= n + m; d++) {
      const Vd = new Int32Array(2 * d + 1);
      const Vp = Vs[d - 1];
      const base = d - 1;
      // k = -d: insertion only (from Vp[k+1]).
      {
        const k = -d;
        const pv = Vp[0] - 1;
        if (pv >= 0 && pv - k <= m) {
          let xx = pv;
          let y = xx - k;
          while (xx < n && y < m && Av[a0 + xx] === Bv[b0 + y]) {
            xx++;
            y++;
          }
          Vd[0] = xx + 1;
          if (xx >= n && y >= m) {
            D = d;
            K = k;
            Vs.push(Vd);
            done = true;
            break outer;
          }
        }
      }
      let vpI = 0;
      let vdI = 2;
      for (let k = -d + 2; k <= d - 2; k += 2, vpI += 2, vdI += 2) {
        const pvD = Vp[vpI] - 1;
        const pvI = Vp[vpI + 2] - 1;
        const xDel = pvD >= 0 && pvD + 1 <= n ? pvD + 1 : -1;
        const xIns = pvI >= 0 && pvI - k <= m ? pvI : -1;
        let xx;
        if (xDel < 0) {
          if (xIns < 0) continue;
          xx = xIns;
        } else if (xIns < 0) {
          xx = xDel;
        } else {
          xx = xDel >= xIns ? xDel : xIns;
        }
        let y = xx - k;
        while (xx < n && y < m && Av[a0 + xx] === Bv[b0 + y]) {
          xx++;
          y++;
        }
        Vd[vdI] = xx + 1;
        if (xx >= n && y >= m) {
          D = d;
          K = k;
          Vs.push(Vd);
          done = true;
          break outer;
        }
      }
      // k = d: deletion only (from Vp[k-1]).
      {
        const k = d;
        const pv = Vp[k - 1 + base] - 1;
        if (pv >= 0 && pv + 1 <= n) {
          let xx = pv + 1;
          let y = xx - k;
          while (xx < n && y < m && Av[a0 + xx] === Bv[b0 + y]) {
            xx++;
            y++;
          }
          Vd[2 * d] = xx + 1;
          if (xx >= n && y >= m) {
            D = d;
            K = k;
            Vs.push(Vd);
            done = true;
            break outer;
          }
        }
      }
      Vs.push(Vd);
    }
  }
  if (!done) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack the first reaching path: ops in reverse, then reversed.
  const ops = [];
  let k = K;
  let cx = n;
  let cy = m;
  for (let d = D; d >= 1; d--) {
    const Vp = Vs[d - 1];
    const base = d - 1;
    let del;
    if (k === -d) {
      del = false;
    } else if (k === d) {
      del = true;
    } else {
      const vDown = Vp[k - 1 + base] - 1;
      const vUp = Vp[k + 1 + base] - 1;
      const xDel = vDown >= 0 && vDown + 1 <= n ? vDown + 1 : -1;
      const xIns = vUp >= 0 && vUp - k <= m ? vUp : -1;
      if (xDel < 0) del = false;
      else if (xIns < 0) del = true;
      else del = xDel >= xIns;
    }
    let px;
    let py;
    if (del) {
      px = Vp[k - 1 + base] - 1;
      py = px - (k - 1);
      while (cx > px + 1) {
        ops.push(KEEP);
        cx--;
        cy--;
      }
      ops.push(DEL);
      cx = px;
      cy = py;
      k--;
    } else {
      px = Vp[k + 1 + base] - 1;
      py = px - (k + 1);
      while (cx > px) {
        ops.push(KEEP);
        cx--;
        cy--;
      }
      ops.push(INS);
      cx = px;
      cy = py;
      k++;
    }
  }
  while (cx > 0) {
    ops.push(KEEP);
    cx--;
    cy--;
  }

  const runs = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === op) last[1]++;
    else runs.push([op, 1]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = splitLines(input.old);
  const b = splitLines(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every distinct line once, so the search compares ints.
  const ids = new Map();
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    const s = a[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    A[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const s = b[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    B[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of myersRuns(A, B, prefix, n - suffix, prefix, m - suffix)) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push(r);
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === KEEP) last[1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DEL) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
