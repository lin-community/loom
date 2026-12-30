# loom

English | [简体中文](README.zh-CN.md)

Zero-VDOM fine-grained reactive web UI framework for [Lin](https://github.com/linlang-dev/lin) `>=0.22.0`, inspired by Vue 3 Vapor Mode.

## Installation

```toml
[dependencies]
"lin-community/loom" = "0.2.4"
```

```bash
lin fetch
```

## Features

- **Signals Reactivity (`loom.reactivity`)**: Platform-independent, reflection-free `Signal[T]`, lazy glitch-free `Computed[T]` (diamond-safe), `Effect` / `Watch`, nested `Batch`, `Untrack`, hierarchical `Scope` / `OnCleanup`, `Context[T]` (`Provide` / `UseContext`), async `Resource[T]` (`CreateResource` / `CreateManualResource` with race protection), reactive `Field[T]` / `Form` validation, fast-path `TrackDep`, and cycle guards.
- **Zero-VDOM Vapor Renderer (`loom`)**: Compiles directly to real DOM node operations (`web.dom`) with fine-grained reactive bindings (`DynText`, `DynAttr`, `DynClass`, `DynStyle`, `DynValue`, `DynChecked`, `DynDisabled`), automatic event listener cleanup on `Scope` disposal, `InjectStyle` / `InjectScopedStyle` (`<style>` ref-counted head injection), and two-way bindings (`ModelValue` / `ModelChecked`).
- **Control Flow, Portals & Transitions**:
  - `Show(cond, render, fallback)` / `ShowWhen(cond, render)` with Comment anchors and automatic branch `Scope` teardown.
  - `Switch(branches, fallback)` / `MatchBranch(cond, render)` multi-branch conditional with zero-leak `Scope` switching.
  - `For(items, keyFn, render)` / `ForReactive(items, keyFn, render)` with true keyed list reconciliation (pre-sized LIS minimal DOM moves, full `NodeId` & `Scope` reuse for retained keys).
  - `Portal(target, render)` for mounting modals/overlays into arbitrary target DOM nodes while preserving ancestor `Scope` ownership and `Context`.
  - `Transition(cond, enterClass, leaveClass, durationMs, render)` for enter/leave CSS class transitions with automatic timer cancellation and `Scope` teardown.
  - `ResourceView` / `Suspense` for declarative `Pending` / `Failed` / `Ready` async rendering.
- **Lightweight Router**: `CreateHashRouter()` / `CreateHistoryRouter()` (backed by `PushState` / `ReplaceState` / `HistoryBack` / `HistoryForward` / `OnPopState`), reactive `FullPath()` / `Path()` / `Query()` / `QueryParams()` / `IsActive()` / `Match()` / `Param()`, `BeforeEach` navigation guards (allow / cancel / redirect with auto-cleanup), `:param` and `*` matching, and `Link()`.
- **Unified Browser, SSR & Hydration Entry**: `Mount(container, render)` for live apps (`--target js-none`), `RenderToString(render)` for zero-leak headless SSR, and `Hydrate(container, render)` for zero-recreation client-side hydration reusing pre-rendered DOM nodes in-place.
- **Zero-Dependency Dev Server & `.loom` SFC Compiler**:
  - `scripts/loomc.mjs` compiles Vue 3 Vapor-style `.loom` Single-File Components (`<script>`, `<script setup>`, `<template>`, `<style scoped>`) directly into zero-VDOM `.lin` code (`{{ expr }}`, `:attr`, `:class-xxx`, `:style-prop`, `@event[.prevent][.stop]`, `v-model`, `v-if`/`v-else`, `v-for` + `:key` / `v-signal`).
  - `scripts/dev-server.mjs` provides static serving, SPA History fallback, `.loom` + `.lin` file watching (auto `loomc` + `lin build --target js-none`), built-in `/__loom/lin-web.mjs` bridge serving from `.lin/deps/web`, and SSE Live Reload (`/__loom_reload`).
  - `scripts/create-loom-app.mjs` scaffolds a ready-to-run starter app from `templates/starter/`.

## Dependencies

- [`lin-community/web`](https://github.com/lin-community/web) (`^0.2.1`) — Browser Web API bindings, mount loader, and native headless DOM/SSR runtime.

## Interaction and Diagnostics

- `ListenScoped(node, event, handler)` ties listeners on arbitrary nodes to the current scope. `FocusOnMount(view, selector)` restores previous focus on disposal. `DialogFocus` also wraps Tab at both ends of a single-root dialog with standard controls in DOM order.
- `AnimateLayout(root, selector, durationMs, change)` measures elements with stable ids before and after a synchronous change. It animates positional differences and honors reduced motion.
- `ForReactiveBy(items, key, equal, render)` skips writes to a retained row if `equal(old, new)` returns true. In a component, add `v-equal="SameRow"` alongside `v-signal` on a keyed loop. The comparison must include every field relevant to the row.
- `KeyedNodeStats()` snapshots cumulative mounted, reused, removed and moved root handles across keyed lists. Moves count actual `insertBefore` calls. `reactivity.SignalWriteCount()` and `EffectRunCount()` report cumulative writes and executions. `reactivity.OnAfterFlush(callback)` observes completed outer flushes without tracking dependencies and unsubscribes on scope disposal.
- Loom disposes owned DOM trees when their views end. A `RawNode` stays externally owned. To dispose it permanently, clear `dom.PreserveTree(node, false)` and call `dom.DisposeTree(node)`.
- `node scripts/dev-server.mjs --root path/to/dist --static` serves a prebuilt directory without generating source files, injecting scripts or watching for changes. For development, the server checks the local Web path dependency before the registry cache.

## Quick Start: Scaffold a New `.loom` SFC App

```bash
node scripts/create-loom-app.mjs ./my-app --name my_app
cd my-app
lin test --no-cache
lin build --target js-none -o dist/my_app.mjs
node ../scripts/dev-server.mjs --root . --entry . --out dist/my_app.mjs --port 5173
```

## `.loom` SFC Syntax Reference

| Syntax | Compiled Lin Vapor Code |
| --- | --- |
| `<script>` / `<script setup name="Card" props="title: String">` | Module imports/structs + typed component `pub fun Card(title: String, ...) -> loom.View` |
| `<slot />` + `<Card title="Hi"><p>Body</p></Card>` | Auto `children: List[loom.View]` param + `loom.Fragment(children)` + child component call |
| `{{ expr }}` | `.DynText(() => "${expr}")` |
| `:attr="expr"` | `.DynAttrStr("attr", () => "${expr}")` |
| `:class-active="cond"` | `.DynClass("active", () => cond)` |
| `:style-color="expr"` | `.DynStyle("color", () => expr)` |
| `@click="fn"` / `@submit.prevent="fn"` | `.OnClick(...)` / `.OnWithOptions("submit", true, false, ...)` |
| `v-model="sig"` | `.ModelValue(sig)` (or `.ModelChecked(sig)` on checkbox) |
| `v-show="cond"` | `.DynStyle("display", () => if cond { "" } else { "none" })` (preserves DOM identity) |
| `v-if` / `v-else-if` / `v-else` | `loom.Show` / `loom.Switch` (auto `Scope` cleanup) |
| `v-for="(item: T) in list" :key="item.id"` | `loom.For(() => list, (item: T) => "${item.id}", ...)` (add `v-signal="sig: reactivity.Signal[T]"` for `loom.ForReactive`) |
| `<style scoped>` | True `[data-v-<hash>]` selector rewriting + `data-v-<hash>` element attribute + `loom.InjectScopedStyle` |

## Development & Verification

```bash
lin fmt --check
lin check --deny-warnings
lin test --no-cache
lin build --target js-none -o .lin/loom.mjs

# Start the zero-dependency dev server with SSE live reload & Source Maps (enabled by default; pass --no-sourcemap to disable)
node scripts/dev-server.mjs --root examples/todomvc --entry examples/todomvc --out dist/todomvc.mjs --port 5173

# Build with Source Map v3 (.mjs.map with embedded sourcesContent) for browser DevTools .lin breakpoint debugging
# (or set `sourcemap = true` under `[package]` in lin.toml)
lin build --target js-none --sourcemap -o .lin/loom.mjs
```

Includes a dedicated benchmark suite (`loom_bench_test.lin`) covering reactive flushing, keyed list reconciliation, and headless SSR rendering.

### Benchmarks (`Lin 0.22.0-rc.1 --opt speed --samples 5 --time 200ms`, `aarch64-macos`)

| Benchmark | `0.2.3` Baseline | `0.2.4` Optimized | Speedup | Allocs/op |
| --- | ---: | ---: | ---: | ---: |
| `BenchSignalDependencyChain100` | `348.0 us` (`16.9 KB`, `295`) | **`175.3 us`** (`0 B`, `0`) | **1.99×** | **-100%** |
| `BenchKeyedForDiffReorder200` | `691.2 us` (`224.9 KB`, `833`) | **`550.6 us`** (`202.9 KB`, `800`) | **1.26×** | -4% |
| `BenchLoomSsrRender200` | `1.1 ms` (`555.0 KB`, `7520`) | **`782.8 us`** (`494.6 KB`, `5319`) | **1.41×** | -29% |

## TodoMVC Example

See [`examples/todomvc`](examples/todomvc/) for a complete TodoMVC + statistics panel + Hash router filter (`#/all`, `#/active`, `#/completed`) with both headless native tests and real headless Chrome E2E verification (`node examples/todomvc/e2e.mjs`).

## License

[Apache-2.0](LICENSE)
