# loom Architecture (`0.2.6`)

> Zero-VDOM, fine-grained reactive web UI framework for `Lin >= 0.22.0`, inspired by Vue 3 Vapor Mode. Built on `lin-community/web` (`^0.2.1`) for browser (`--target js-none`), headless SSR (`RenderToString`), and in-place DOM hydration (`Hydrate`).

## 1. Acyclic DAG Layering & Dependencies

`loom` splits cleanly into a platform-independent reactive graph kernel (`src/reactivity/`) and a Zero-VDOM Vapor DOM renderer, router, and hydration runtime (`src/`):

```text
Layer 3 (App Surface)   : src/loom.lin, src/router.lin, src/hydrate.lin, src/interaction.lin
Layer 2 (Vapor DOM)     : src/control.lin, src/control_for.lin, src/element.lin, src/style.lin, src/view.lin
Layer 1 (Reactivity)    : src/reactivity/{runtime,scope,signal,computed,effect,context,resource,form}.lin
Tooling (Optional JS)   : scripts/loomc.mjs (.loom SFC compiler), scripts/dev-server.mjs, scripts/create-loom-app.mjs
```

### Direct Registry Dependency (`lin.toml`)
- `lin-community/web` (`^0.2.1`): browser Web API bindings (`web.dom`), JS mount loader, and native headless DOM/SSR runtime.

## 2. Core State Machines & Reactive Contracts

1. **Fine-Grained Reactive Graph (`loom.reactivity`)**:
   - `Signal[T]`, lazy diamond-safe glitch-free `Computed[T]`, `Effect` / `Watch`, nested `Batch`, `Untrack`, hierarchical `Scope` / `OnCleanup`, `Context[T]` (`Provide` / `UseContext`), async `Resource[T]` (`CreateResource` / `CreateManualResource` with stale-response race protection), and reactive `Field[T]` / `Form` validation.
   - Fast-path `TrackDep` with cycle guards and diagnostic hooks (`SignalWriteCount()`, `EffectRunCount()`, `OnAfterFlush(callback)`).
2. **Zero-VDOM Vapor Renderer (`src/element.lin`, `src/view.lin`, `src/style.lin`)**:
   - Compiles reactive bindings directly to targeted `web.dom` mutations (`DynText`, `DynAttr`, `DynClass`, `DynStyle`, `DynValue`, `DynChecked`, `DynDisabled`, `ModelValue`, `ModelChecked`).
   - Ref-counted `<style>` injection via `InjectStyle` / `InjectScopedStyle` (`[data-v-<hash>]`).
   - Automatic event-listener and owned DOM tree disposal on `Scope` teardown (`RawNode` remains externally owned until `dom.PreserveTree(node, false)` + `dom.DisposeTree(node)`).
3. **Keyed Control Flow & Hydration (`src/control.lin`, `src/control_for.lin`, `src/hydrate.lin`)**:
   - `Show`, `Switch`/`MatchBranch`, `Portal`, `Transition`, and `ResourceView`/`Suspense` use Comment anchors and deterministic `Scope` disposal.
   - `For` / `ForReactive` / `ForReactiveBy` use pre-sized Longest Increasing Subsequence (LIS) keyed reconciliation reusing `NodeId` & `Scope` handles with minimal `insertBefore` moves (`KeyedNodeStats()`).
   - `Mount` (client), `RenderToString` (zero-leak headless SSR), and `Hydrate` (in-place DOM node reuse without recreation) share one unified `View` tree.
4. **Client Router & Interaction Utilities (`src/router.lin`, `src/interaction.lin`)**:
   - `CreateHashRouter` / `CreateHistoryRouter` with reactive `Path`/`Query`/`Param`, `:param` & `*` matching, and auto-cleaned `BeforeEach` guards (allow/cancel/redirect).
   - `ListenScoped`, `FocusOnMount`, `DialogFocus` (Tab-wrap focus trap), and `AnimateLayout` (FLIP with reduced-motion respect).

## 3. Failure Degradation & Safety Boundaries

- **Cycle & Leak Protection**: Reactive dependency cycles are detected and guarded; every branch switch (`Show`, `Switch`, `For`, `Transition`, `BeforeEach`) disposes its child `Scope` deterministically to prevent listener/timer leaks.
- **Async Race Safety**: `CreateResource` / `CreateManualResource` discard out-of-order stale completions.
- **Zero-Dependency Dev Server**: `scripts/dev-server.mjs` uses Node.js stdlib only (plus `--static` read-only mode without source generation or script injection).

## 4. Explicit Non-Goals

- **No Virtual DOM diffing tree**: `loom` commits strictly to direct fine-grained DOM operations and scoped reactive closures.
- **No runtime template interpreter in browser**: `.loom` SFCs are compiled ahead-of-time to static typed `.lin` code by `scripts/loomc.mjs`.
- **No full-stack backend server**: pair `loom` with `arbor`, `web-kit`, or `smart-http` for HTTP/API serving.
