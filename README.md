# Faster makefun-diff drop-in

A drop-in replacement for makefun-diff 1.0.0 that returns byte-identical output at
lower CPU cost. Same Myers greedy search rule, same deletion-preferred tie-break,
same patch writer — engineered to avoid the object-allocation churn that dominates
the baseline's runtime.

[![make.fun](https://make.fun/badge.svg)](https://make.fun)
