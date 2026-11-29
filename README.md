# Faster makefun-diff drop-in

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/odockdai/diff-speed-faster-dropin/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/odockdai/diff-speed-faster-dropin/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

An entry for make.fun's ["Diff two texts faster, 27 November 2026"](https://make.fun/bounty/diff-speed-01-run-20261126) bounty ($100 in USDC). A drop-in replacement for makefun-diff 1.0.0 that returns byte-identical output at lower CPU cost: the same Myers greedy search rule, the same deletion-preferred tie-break, the same patch writer — engineered to avoid the object-allocation churn that dominates the baseline's runtime, reconstructing the edit script by backtracking over a compact integer frontier instead of linked path objects.

`main.ts` is the competition's driver; `solve.js` is the faster module.
