// Optimized drop-in for makefun-diff 1.0.0 — byte-identical output, lower CPU.
//
// Same rule exactly: common prefix/suffix stripped, then Myers's greedy search from the
// first lines keeping the furthest-reaching path on each diagonal, deletion preferred on
// ties, no edge pruning, snakes followed fully; the first path to reach both ends is the
// script. Same patch writer. The speed is engineering, not a different rule.
//
// The baseline allocates 2-3 linked path objects per inner-loop step (~20M allocations
// for these inputs, dominated by GC) and compares lines as full strings. Here the search
// frontier is a flat integer array of furthest-x per diagonal and the edit script is
// reconstructed by backtracking over a compact per-step trace, reproducing the identical
// greedy choices — Myers's furthest-reaching search with a fixed tie-break yields one
// deterministic script, so backtracking it recovers the same script the baseline
// materializes. Lines are compared as strings exactly as the baseline does.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0, DELETE = 1, INSERT = 2;

function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const trailingEmpty = parts[last] === '';
  const n = trailingEmpty ? last : last + 1;
  const lines = new Array(n);
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (!trailingEmpty) lines[last] = parts[last];
  return lines;
}

// Allocation-light Myers producing the SAME run list as the baseline.
// a, b are the window line arrays (already prefix/suffix-stripped); n, m their lengths.
function editRuns(a, n, b, m) {
  if (n === 0 && m === 0) return [];

  const maxEdit = n + m;

  // Flat frontier: furthest x consumed per diagonal, indexed by diagonal + offset.
  // Positions are "lines consumed" counts (0-based), not the baseline's -1-shifted oldPos.
  // The diagonal band reachable at step d is [-d, d]; we keep per-step snapshots only of
  // that narrow band in one packed triangular buffer to make backtracking cache-friendly.

  // Packed triangular trace: row d has (d+1) entries for diagonals -d,-d+2,...,d.
  // Total size sum_{d=0}^{D}(d+1) — but we don't know D ahead. We append row by row into
  // a growable array of Int32Array rows.
  const trace = [];
  const offset0 = 0; // row-local index base handled inline

  // d = 0: snake from origin on diagonal 0.
  let x0 = 0, y0 = 0;
  while (x0 < n && y0 < m && a[x0] === b[y0]) { x0++; y0++; }
  const row0 = new Int32Array(1);
  row0[0] = x0;
  trace.push(row0);
  if (x0 >= n && y0 >= m) {
    return x0 > 0 ? [{ kind: KEEP, count: x0 }] : [];
  }

  let foundD = -1;
  let finalX = -1, finalY = -1;

  for (let d = 1; d <= maxEdit; d++) {
    const rowLen = d + 1;
    const row = new Int32Array(rowLen);
    const prev = trace[d - 1];
    const prevBase = -(d - 1);
    let done = false;

    for (let k = -d; k <= d; k += 2) {
      // candidates with feasibility (never move past either end), deletion wins ties —
      // the exact baseline tie-break. Inline index computation: prev diagonal kk sits at
      // (kk - prevBase) >> 1 within prev row.
      let xDel = -1, xIns = -1, canRemove = false, canAdd = false;

      const km1 = k - 1;
      if (km1 >= prevBase && km1 <= (d - 1)) {
        const px = prev[(km1 - prevBase) >> 1];
        // deletion consumes one more old line; valid if it does not move past old end
        if (px < n) { xDel = px + 1; canRemove = true; }
      }
      const kp1 = k + 1;
      if (kp1 >= prevBase && kp1 <= (d - 1)) {
        const px = prev[(kp1 - prevBase) >> 1];
        const yy = px - kp1;
        // insertion consumes one more new line; valid if it does not move past new end
        if (yy < m) { xIns = px; canAdd = true; }
      }

      const ri = (k + d) >> 1;
      if (!canRemove && !canAdd) {
        row[ri] = -1;
        continue;
      }

      let x;
      if (canRemove && canAdd) {
        // baseline: pick candidate further into old text; deletion wins equal points.
        // byDeletion = removePath.oldPos + 1 == prev x consumed on k-1 (== xDel - 1 + 1 - 1)
        // In consumed-count terms: deletion candidate pre-step x = xDel - 1, insertion
        // candidate pre-step x = xIns. Baseline compares (del pre x) vs (ins pre x - 1)...
        // Reproduce exactly: deletion chosen when (xDel - 1) >= (xIns - 1).
        x = ((xDel - 1) >= (xIns - 1)) ? xDel : xIns;
      } else if (canRemove) {
        x = xDel;
      } else {
        x = xIns;
      }

      // snake: follow equal lines fully
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }

      row[ri] = x;

      if (x >= n && y >= m) {
        foundD = d;
        finalX = x; finalY = y;
        done = true;
        // continue writing the row is unnecessary; store partial row and stop
        break;
      }
    }
    trace.push(row);
    if (done) break;
  }

  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // ---- backtrack over the packed trace to reconstruct the identical greedy script ----
  const revOps = [];
  let x = finalX, y = finalY;

  for (let d = foundD; d >= 1; d--) {
    const k = x - y;
    const cur = trace[d];
    // the x recorded on this diagonal at this step (post-snake)
    // predecessor decision mirrors the forward tie-break against trace[d-1]
    const prev = trace[d - 1];
    const prevBase = -(d - 1);

    let xDel = -1, xIns = -1, canRemove = false, canAdd = false;
    const km1 = k - 1;
    if (km1 >= prevBase && km1 <= (d - 1)) {
      const px = prev[(km1 - prevBase) >> 1];
      if (px < n) { xDel = px + 1; canRemove = true; }
    }
    const kp1 = k + 1;
    if (kp1 >= prevBase && kp1 <= (d - 1)) {
      const px = prev[(kp1 - prevBase) >> 1];
      const yy = px - kp1;
      if (yy < m) { xIns = px; canAdd = true; }
    }

    let editKind, afterX;
    if (canRemove && canAdd) {
      if ((xDel - 1) >= (xIns - 1)) { editKind = DELETE; afterX = xDel; }
      else { editKind = INSERT; afterX = xIns; }
    } else if (canRemove) {
      editKind = DELETE; afterX = xDel;
    } else {
      editKind = INSERT; afterX = xIns;
    }

    // snake length = how far forward the snake ran from the post-edit point to current x
    const snakeLen = x - afterX;
    if (snakeLen > 0) revOps.push({ kind: KEEP, count: snakeLen });
    revOps.push({ kind: editKind, count: 1 });

    // step back to the pre-edit frontier position
    if (editKind === DELETE) {
      x = afterX - 1;
      y = x - (k - 1);
    } else {
      x = afterX;
      y = x - (k + 1);
    }
  }
  // residual snake at d=0
  if (x > 0) revOps.push({ kind: KEEP, count: x });

  revOps.reverse();

  // merge consecutive same-kind runs (the baseline grows same-kind runs together)
  const merged = [];
  for (const r of revOps) {
    const lastM = merged[merged.length - 1];
    if (lastM && lastM.kind === r.kind) lastM.count += r.count;
    else merged.push({ kind: r.kind, count: r.count });
  }
  return merged;
}

function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length, m = b.length;

  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const aMid = a.slice(prefix, n - suffix);
  const bMid = b.slice(prefix, m - suffix);

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(aMid, aMid.length, bMid, bMid.length);
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h && h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [FORMAT + ' old=' + n + ' new=' + m + ' hunks=' + hunks.length + ' deleted=' + deleted + ' inserted=' + inserted + '\n'];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push('@ ' + (oldStart + 1) + ' ' + (oldEnd - oldStart) + ' ' + (newStart + 1) + ' ' + (newEnd - newStart) + '\n');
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

/** makefun-diff 1.0.0's answer for one case's input — the contract main.ts imports. */
export function run(input) {
  return diffPatch(input);
}
