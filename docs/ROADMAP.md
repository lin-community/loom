# loom Roadmap (`0.2.6`)

## 1. Current Baseline (`v0.2.6` · `Lin >= 0.22.0`)

- Zero-VDOM fine-grained reactive framework (`loom.reactivity` + Vapor DOM + Router + SSR + Hydration + `.loom` SFC compiler + TodoMVC Chrome E2E).
- Verified `Lin 0.22.0` (`aarch64-macos`, `--opt speed --samples 3 --time 100ms`) benchmarks:
  - `BenchSignalDependencyChain100`: `181.8 us` (`0 B / 0 allocs`, `1.91x` faster than `0.2.3`)
  - `BenchKeyedForDiffReorder200`: `79.4 us` (`0 B / 0 allocs`, `8.71x` faster than `0.2.3`)
  - `BenchLoomSsrRender200`: `975.6 us` (`491.0 KB / 5,278 allocs`, `1.13x` faster than `0.2.3`)

## 2. Staged Evolution

| Stage | Focus | Key Deliverables | Upstream Prerequisites |
| :--- | :--- | :--- | :--- |
| **Stage 1 (Current `0.2.x`)** | Zero-Alloc Reactivity & Vapor Parity | Glitch-free Signals/Computed/Effects, LIS keyed `For`/`ForReactiveBy`, SSR + `Hydrate`, Hash/History Router, `DialogFocus`/`AnimateLayout`, `.loom` SFC + Source Map v3 dev server. | `lin-community/web ^0.2.1`, `Lin 0.22.0 --target js-none --sourcemap` |
| **Stage 2 (`0.3.x`)** | Streaming SSR & SFC Diagnostics | Streaming SSR chunks (`RenderToStream`), richer `.loom` compiler source-span diagnostics, and tighter SSR allocation reduction (`BenchLoomSsrRender200`). | `web` streaming writer hooks, `Lin` JS backend optimizations |
| **Stage 3 (`1.0-rc`)** | Pre-1.0 API Freeze | Freeze `loom.reactivity`, `View`, `ForReactive`, `Router`, and `.loom` SFC syntax (`semver-check 0 breaking`), expand cross-browser headless E2E matrix. | `Lin 1.0` `js-none` target freeze, `web 1.0-rc` |

## 3. Honest Grade Exit Criteria (C -> B -> A -> S)

- **Grade C**: Compiles cleanly on native & `--target js-none` with `0` warnings; passes `loom` + `loom.reactivity` unit tests.
- **Grade B**: Zero-leak `Scope` disposal verified across `Show`/`Switch`/`For`/`Portal`/`Transition`, headless SSR + `Hydrate` parity, real headless Chrome TodoMVC E2E passing.
- **Grade A**: All non-test `.lin <= 600L`, `fmt`/`check`/`test` (def + `--opt speed` + `--race`) + `js-none` build + `semver-check 0 breaking` + `publish --dry-run` PASS, real `Lin 0.22.0` benchmarks, and complete Tier 2 docs (`README*.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `llms.txt`).
- **Grade S**: Large-scale keyed reconciliation & SSR stress/fuzz soak (`>= 60s` local + multi-browser E2E matrix) verifying zero DOM/scope leaks and zero hydration mismatches.
