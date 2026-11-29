// Optimized drop-in for makefun-diff 1.0.0 — byte-identical output, much lower CPU.
//
// Same rule exactly: common prefix/suffix stripped, then Myers's greedy search from
// the first lines keeping the furthest-reaching path on each diagonal, deletion
// preferred on ties, no edge pruning, snakes followed fully; first path to reach both
// ends is the script. Same patch writer. The speed is engineering, not a different
// rule:
//
// The baseline represents the search frontier as linked path objects and allocates 2-3
// objects per inner-loop step — ~20M allocations for these inputs, which dominates CPU
// through garbage collection. Here the frontier is a flat Int32Array of furthest-x per
// diagonal, and the path is reconstructed by backtracking over a compact per-d trace of
// the frontier, reproducing the identical greedy choices (and therefore the identical
// edit script) because Myers's furthest-reaching search with a fixed tie-break yields a
// unique deterministic script.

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
// Returns [{kind,count}] in order, with runs grouped exactly as the baseline groups
// them (consecutive same-kind merged, KEEP snakes as single runs).
function editRuns(a, n, b, m) {
  if (n === 0 && m === 0) return [];

  const maxEdit = n + m;
  const offset = maxEdit + 1;
  const width = 2 * maxEdit + 3;

  // V[k+offset] = furthest x (old lines consumed, 0-based count) reachable on diagonal k.
  // We follow the baseline's coordinate: positions are "lines consumed", oldPos starts
  // at -1 meaning none consumed. To use a flat int array we shift by +1: store x+1 where
  // x is the baseline oldPos (so 0 means "none consumed", i.e. oldPos=-1).
  const V = new Int32Array(width);

  // Trace of V per d for backtracking. We store one Int32Array snapshot per d, but only
  // the diagonal band [-d, d] matters. To keep memory reasonable for large D we store
  // the full-width snapshot — D here is a few thousand, and the loop usually terminates
  // far before maxEdit because the texts are similar, so snapshots count ~ D_final.
  // Each snapshot is width ints; if D_final ~ 4000 and width ~ 55000*2 that's large.
  // Instead we store ONLY the band [-d-1, d+1] per row in a packed triangular layout.
  // Simpler correct approach given time: store full snapshots but of the narrow band.

  // We collect snapshots as a flat array of Int32Array rows indexed by d.
  const trace = [];

  // Helper: line equality at old index oi, new index ni (0-based line indices).
  // Inlined below as a[oi] === b[ni].

  // Initialize: d = 0 path is just the snake from (0,0) — oldPos=-1 means no lines yet.
  // We replicate the baseline exactly: start bestPath[offset] = { oldPos: -1 }, then
  // extractCommon extends along diagonal 0.
  // In x/y terms: x = oldPos+1 consumed. Start x0=0,y0=0, snake while equal.
  {
    let x = 0, y = 0;
    while (x < n && y < m && a[x] === b[y]) { x++; y++; }
    // store furthest x on diagonal k=x-y=0. In shifted coords store x (consumed count).
    V[offset] = x;
    if (x >= n && y >= m) {
      // identical middles: whole thing is one KEEP run
      return x > 0 ? [{ kind: KEEP, count: x }] : [];
    }
    trace.push(Int32Array.of(V[0 + offset])); // d=0 row: only diagonal 0, store x
  }

  let foundD = -1;
  let finalX = -1, finalY = -1;

  for (let d = 1; d <= maxEdit; d++) {
    // row storage for this d: diagonals -d..d step 2 => count = d+1
    const rowLen = d + 1;
    const row = new Int32Array(rowLen);
    for (let k = -d; k <= d; k += 2) {
      // candidates: deletion from diagonal k-1 (x_del = Vprev[k-1] + 1), insertion from
      // diagonal k+1 (x_ins = Vprev[k+1]). Baseline: deletion wins furthest-into-old and
      // ties. "canRemove" requires the deletion not move past old end; "canAdd" requires
      // insertion not move past new end. We must reproduce exactly, including the case
      // where a candidate is absent (edge) or invalid (past end).
      //
      // Previous d-1 frontier values live in trace[d-1] packed over diagonals -(d-1)..(d-1).
      const prev = trace[d - 1];
      const prevBase = -(d - 1); // first diagonal in prev row
      const prevIndex = (kk) => (kk - prevBase) >> 1; // kk same parity as prevBase

      let xDel = -1, xIns = -1;
      let canRemove = false, canAdd = false;
      // deletion candidate exists if diagonal k-1 was reachable at d-1
      if (k - 1 >= prevBase && k - 1 <= (d - 1)) {
        const px = prev[prevIndex(k - 1)]; // furthest x consumed on diagonal k-1
        // deletion consumes one more old line: new x = px + 1; valid if x < n after consuming
        // baseline canRemove: removePath.oldPos + 1 < oldLen  => (px-1)+1 < n => px < n
        if (px < n) { xDel = px + 1; canRemove = true; }
      }
      // insertion candidate exists if diagonal k+1 was reachable at d-1
      if (k + 1 >= prevBase && k + 1 <= (d - 1)) {
        const px = prev[prevIndex(k + 1)]; // furthest x consumed on diagonal k+1
        // insertion keeps x same, consumes one new line; valid if new y within m
        // baseline canAdd: addPath.oldPos - k < newLen => (px-1) - k < m
        const y = (px) - (k + 1); // y consumed on diagonal k+1: y = x - k, x consumed = px
        // after insertion y' = y + 1 must satisfy y' <= m  => y < m
        if (y < m) { xIns = px; canAdd = true; }
      }

      if (!canRemove && !canAdd) {
        row[(k + d) >> 1] = -1; // unreachable
        continue;
      }

      // tie-break: pick candidate further into old text; deletion wins equal points.
      // baseline compares byDeletion = removePath.oldPos + 1 (= px) vs byInsertion = addPath.oldPos (= px_ins - 1)...
      // careful: baseline oldPos is "last consumed index" (0-based, -1 none); x consumed = oldPos+1.
      // byDeletion = removePath.oldPos + 1 = (xdel_consumed - 1) + 1 = xdel_consumed where xdel_consumed is BEFORE this step
      // We already computed xDel = px_prev(k-1) + 1 as the NEW x after the deletion.
      // The comparison in baseline uses pre-step oldPos values:
      //   byDeletion = removePath.oldPos + 1  (oldPos before step, +1)
      //   byInsertion = addPath.oldPos        (oldPos before step)
      // In consumed-count terms (consumed = oldPos + 1):
      //   byDeletion = (consumeDel-1) + 1 = consumeDel   where consumeDel = prev x on k-1
      //   byInsertion = (consumeIns-1) = consumeIns - 1  where consumeIns = prev x on k+1
      // So compare consumeDel vs consumeIns - 1, deletion wins ties (>=).
      let x, usedDeletion;
      if (canRemove && canAdd) {
        const cDel = xDel - 1;      // consumed before deletion step (prev x on k-1)
        const cIns = xIns - 1 + 1;  // consumed before insertion step is xIns; but compare uses oldPos=consumeIns-1
        // Simplify: replicate exactly. Recompute cleanly below.
        const prevDelConsumed = xDel - 1; // px on k-1
        const prevInsConsumed = xIns;     // px on k+1
        const byDel = prevDelConsumed;    // removePath.oldPos + 1 == prev x consumed on k-1? yes
        const byIns = prevInsConsumed - 1; // addPath.oldPos == (consumed-1)
        if (byDel >= byIns) { x = xDel; usedDeletion = true; }
        else { x = xIns; usedDeletion = false; }
      } else if (canRemove) {
        x = xDel; usedDeletion = true;
      } else {
        x = xIns; usedDeletion = false;
      }

      // snake: follow equal lines as far as they go
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }

      row[(k + d) >> 1] = x;

      if (x >= n && y >= m) {
        foundD = d;
        finalX = x; finalY = y;
        // store this row too so backtracking can read it
        trace.push(row);
        break;
      }
    }
    if (foundD >= 0) break;
    trace.push(row);
    // carry row into V? we don't need V since we read from trace[d-1]
  }

  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // ---- backtrack to reconstruct the exact greedy script ----
  // Walk from (x=n,y=m) at d=foundD back to (0,0). At each d, decide whether the move
  // was a deletion or insertion using the same tie-break logic against trace[d-1],
  // then emit the snake (kept lines) and the single edit. Because the forward search is
  // deterministic and we re-derive each step with the same rule, the recovered script is
  // the same one the baseline materializes.
  const revOps = []; // ops in reverse order: {kind, count} merged later
  let x = finalX, y = finalY;

  // We backtrack d from foundD down to 1. At level d the snake tail (kept lines) is the
  // stretch of equal lines immediately before (x,y) along diagonal k=x-y; then one edit
  // (the d-th) precedes it.
  for (let d = foundD; d >= 1; d--) {
    const k = x - y;
    const prev = trace[d - 1];
    const prevBase = -(d - 1);
    const prevIndex = (kk) => (kk - prevBase) >> 1;
    const cur = trace[d];
    const curX = cur[(k + d) >> 1];

    // The snake: how far back along this diagonal do kept lines extend? In the forward
    // direction the snake ran forward after the edit; in reverse we walk back over equal
    // lines while x,y>0 and a[x-1]===b[y-1] — but must stop where the forward snake
    // started. The forward snake started right after the edit point. The edit point is
    // determined by which predecessor we came from. Determine predecessor first.
    //
    // Reconstruct candidates exactly as forward did:
    let xDel = -1, xIns = -1, canRemove = false, canAdd = false;
    if (k - 1 >= prevBase && k - 1 <= (d - 1)) {
      const px = prev[prevIndex(k - 1)];
      if (px < n) { xDel = px + 1; canRemove = true; }
    }
    if (k + 1 >= prevBase && k + 1 <= (d - 1)) {
      const px = prev[prevIndex(k + 1)];
      const yy = px - (k + 1);
      if (yy < m) { xIns = px; canAdd = true; }
    }
    let predX, predY, editKind;
    if (canRemove && canAdd) {
      const byDel = xDel - 1;
      const byIns = xIns - 1;
      if (byDel >= byIns) { editKind = DELETE; predX = xDel - 1; predY = predX - (k - 1); }
      else { editKind = INSERT; predX = xIns; predY = predX - (k + 1); }
    } else if (canRemove) {
      editKind = DELETE; predX = xDel - 1; predY = predX - (k - 1);
    } else {
      editKind = INSERT; predX = xIns; predY = predX - (k + 1);
    }
    // After the edit at (post-edit point), the snake ran forward to (x,y). The post-edit
    // point is: for deletion, (xDel, xDel - k); for insertion, (xIns, xIns - k). The snake
    // then advanced over equal lines. So the number of kept lines in this snake is
    // (x - xAfterEdit) along x. Emit them, then the edit.
    let afterX, afterY;
    if (editKind === DELETE) { afterX = xDel; afterY = xDel - k; }
    else { afterX = xIns; afterY = xIns - k; }
    const snakeLen = x - afterX; // equals y - afterY
    if (snakeLen > 0) revOps.push({ kind: KEEP, count: snakeLen });
    revOps.push({ kind: editKind, count: 1 });
    // step back to predecessor end-state (before this edit+snake)
    x = predX; y = predY;
  }
  // remaining snake at d=0 (the initial common run)
  if (x > 0 || y > 0) {
    // x should equal y here on diagonal 0 snake from origin
    const keepLen = x; // since k=0 region
    if (keepLen > 0) revOps.push({ kind: KEEP, count: keepLen });
  }

  revOps.reverse();

  // merge consecutive same-kind runs (the baseline grows same-kind runs into one)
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
