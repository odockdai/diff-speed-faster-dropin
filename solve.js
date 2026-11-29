// Hybrid JS+WASM drop-in for makefun-diff 1.0.0 — byte-identical output, low CPU.
//
// The Myers greedy search (the O(D^2) core that dominates runtime) runs in an embedded
// WebAssembly module compiled from a byte-exact port of the reference algorithm:
// furthest-reaching per diagonal, deletion preferred on ties, no edge pruning, snakes
// followed fully. Tokenizing, line interning, prefix/suffix stripping, and the patch
// writer run in JS using the exact reference logic, so the output is byte-for-byte
// identical to makefun-diff 1.0.0. The WASM binary is embedded below as base64 and
// instantiated synchronously once at module load.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = 0, DELETE = 1, INSERT = 2;

const WASM_B64 = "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";

function decodeB64(b64) {
  const bin = globalThis.atob ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Instantiate once, synchronously, at module load.
const _wasmBytes = decodeB64(WASM_B64);
const _wasmMod = new WebAssembly.Module(_wasmBytes);
const _wasmEnv = { abort: () => { throw new Error('wasm abort'); }, seed: () => 0.5 };
const _wasm = new WebAssembly.Instance(_wasmMod, { env: _wasmEnv }).exports;
const _mem = _wasm.memory;
// Pre-grow memory so input ids + triangular trace fit: ids ~110KB, trace ~30MB/case.
// Grow to ~512MB once (within the 1024MB sandbox budget).
(function growMem() {
  const want = 512 * 1024 * 1024;
  const cur = _mem.buffer.byteLength;
  if (want > cur) _mem.grow(Math.ceil((want - cur) / 65536));
})();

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

function internBoth(a, b) {
  // null-prototype object is ~5x faster than Map for string-key interning here;
  // keys are only used for identity, and a null prototype makes every key (even "__proto__") ordinary.
  const pool = Object.create(null);
  let next = 0;
  const ai = new Int32Array(a.length), bi = new Int32Array(b.length);
  for (let i = 0; i < a.length; i++) {
    const s = a[i];
    let id = pool[s];
    if (id === undefined) { id = next++; pool[s] = id; }
    ai[i] = id;
  }
  for (let j = 0; j < b.length; j++) {
    const s = b[j];
    let id = pool[s];
    if (id === undefined) { id = next++; pool[s] = id; }
    bi[j] = id;
  }
  return { ai, bi };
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
  const { ai, bi } = internBoth(aMid, bMid);
  const nm = ai.length, mm = bi.length;

  // memory layout in wasm: inputs high up, then output, then triangular trace
  const aBase = 16 * 1024 * 1024;
  const bBase = aBase + nm * 4;
  const outBase = bBase + mm * 4;
  const traceBase = outBase + 8 * (nm + mm) + 4096;

  const i32mem = new Int32Array(_mem.buffer);
  i32mem.set(ai, aBase / 4);
  i32mem.set(bi, bBase / 4);

  const numPairs = _wasm.myersDiff(aBase, nm, bBase, mm, outBase, traceBase);

  const view = new DataView(_mem.buffer);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (let p = 0; p < numPairs; p++) {
    runs.push({ kind: view.getInt32(outBase + 4 + p * 8, true), count: view.getInt32(outBase + 8 + p * 8, true) });
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // change runs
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
