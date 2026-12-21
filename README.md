# loom

Zero-VDOM fine-grained reactive web UI framework for [Lin](https://github.com/linlang-dev/lin), inspired by Vue 3 Vapor Mode.

面向 [Lin](https://github.com/linlang-dev/lin) 的零 VDOM 细粒度响应式 Web UI 框架，灵感源自 Vue 3 Vapor Mode。

[English](#english) | [简体中文](#简体中文)

---

## English

### Features

- **Signals Reactivity (`loom.reactivity`)**: Platform-independent, reflection-free `Signal[T]`, lazy glitch-free `Computed[T]` (diamond-safe), `Effect` / `Watch`, nested `Batch`, `Untrack`, hierarchical `Scope` / `OnCleanup`, `Context[T]` (`Provide` / `UseContext`), async `Resource[T]` (`CreateResource` / `CreateManualResource` with race protection), reactive `Field[T]` / `Form` validation, and cycle guards.
- **Zero-VDOM Vapor Renderer (`loom`)**: Compiles directly to real DOM node operations (`web.dom`) with fine-grained reactive bindings (`DynText`, `DynAttr`, `DynClass`, `DynStyle`, `DynValue`, `DynChecked`, `DynDisabled`), automatic event listener cleanup on `Scope` disposal, `InjectStyle` / `InjectScopedStyle` (`<style>` ref-counted head injection), and two-way bindings (`ModelValue` / `ModelChecked`).
- **Control Flow, Portals & Transitions**:
  - `Show(cond, render, fallback)` / `ShowWhen(cond, render)` with Comment anchors and automatic branch `Scope` teardown.
  - `Switch(branches, fallback)` / `MatchBranch(cond, render)` multi-branch conditional with zero-leak `Scope` switching.
  - `For(items, keyFn, render)` / `ForReactive(items, keyFn, render)` with true keyed list reconciliation (LIS minimal DOM moves, full `NodeId` & `Scope` reuse for retained keys).
  - `Portal(target, render)` for mounting modals/overlays into arbitrary target DOM nodes while preserving ancestor `Scope` ownership and `Context`.
  - `Transition(cond, enterClass, leaveClass, durationMs, render)` for enter/leave CSS class transitions with automatic timer cancellation and `Scope` teardown.
  - `ResourceView` / `Suspense` for declarative `Pending` / `Failed` / `Ready` async rendering.
- **Lightweight Router**: `CreateHashRouter()` / `CreateHistoryRouter()` (backed by `PushState` / `ReplaceState` / `HistoryBack` / `HistoryForward` / `OnPopState`), reactive `FullPath()` / `Path()` / `Query()` / `QueryParams()` / `IsActive()` / `Match()` / `Param()`, `BeforeEach` navigation guards (allow / cancel / redirect with auto-cleanup), `:param` and `*` matching, and `Link()`.
- **Unified Browser, SSR & Hydration Entry**: `Mount(container, render)` for live apps (`--target js-none`), `RenderToString(render)` for zero-leak headless SSR, and `Hydrate(container, render)` for zero-recreation client-side hydration reusing pre-rendered DOM nodes in-place.
- **Zero-Dependency Dev Server & `.loom` SFC Compiler**:
  - `scripts/loomc.mjs` compiles Vue 3 Vapor-style `.loom` Single-File Components (`<script>`, `<script setup>`, `<template>`, `<style scoped>`) directly into zero-VDOM `.lin` code (`{{ expr }}`, `:attr`, `:class-xxx`, `:style-prop`, `@event[.prevent][.stop]`, `v-model`, `v-if`/`v-else`, `v-for` + `:key` / `v-signal`).
  - `scripts/dev-server.mjs` provides static serving, SPA History fallback, `.loom` + `.lin` file watching (auto `loomc` + `lin build --target js-none`), built-in `/__loom/lin-web.mjs` bridge serving from `.lin/deps/web`, and SSE Live Reload (`/__loom_reload`).
  - `scripts/create-loom-app.mjs` scaffolds a ready-to-run starter app from `templates/starter/`.

### Dependencies

- [`lin-community/web`](https://github.com/lin-community/web) (`^0.2.0`) — Browser Web API bindings, mount loader, and native headless DOM/SSR runtime. Tested with Lin `0.19.2`.

### Interaction and diagnostics

- `ListenScoped(node, event, handler)` ties listeners on arbitrary nodes to the current scope. `FocusOnMount(view, selector)` restores previous focus on disposal. `DialogFocus` also wraps Tab at both ends of a single-root dialog with standard controls in DOM order.
- `AnimateLayout(root, selector, durationMs, change)` measures elements with stable ids before and after a synchronous change. It animates positional differences and honors reduced motion.
- `ForReactiveBy(items, key, equal, render)` skips writes to a retained row if `equal(old, new)` returns true. In a component, add `v-equal="SameRow"` alongside `v-signal` on a keyed loop. The comparison must include every field relevant to the row.
- `KeyedNodeStats()` snapshots cumulative mounted, reused, removed and moved root handles across keyed lists. Moves count actual `insertBefore` calls. `reactivity.SignalWriteCount()` and `EffectRunCount()` report cumulative writes and executions. `reactivity.OnAfterFlush(callback)` observes completed outer flushes without tracking dependencies and unsubscribes on scope disposal.
- Loom disposes owned DOM trees when their views end. A `RawNode` stays externally owned. To dispose it permanently, clear `dom.PreserveTree(node, false)` and call `dom.DisposeTree(node)`.
- `node scripts/dev-server.mjs --root path/to/dist --static` serves a prebuilt directory without generating source files, injecting scripts or watching for changes. For development, the server checks the local Web path dependency before the registry cache.

### Quick Start: Scaffold a New `.loom` SFC App

```bash
node scripts/create-loom-app.mjs ./my-app --name my_app
cd my-app
lin test --no-cache
lin build --target js-none -o dist/my_app.mjs
node ../scripts/dev-server.mjs --root . --entry . --out dist/my_app.mjs --port 5173
```

### `.loom` SFC Syntax Reference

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

### Development & Verification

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

### TodoMVC Example

See [`examples/todomvc`](examples/todomvc/) for a complete TodoMVC + statistics panel + Hash router filter (`#/all`, `#/active`, `#/completed`) with both headless native tests and real headless Chrome E2E verification (`node examples/todomvc/e2e.mjs`).

---

## 简体中文

### 核心特性

- **Signals 响应式内核（`loom.reactivity`）**：平台无关、零反射的 `Signal[T]`、懒求值且菱形依赖 glitch-free 的 `Computed[T]`、`Effect` / `Watch`、嵌套 `Batch`、`Untrack`、树形 `Scope` / `OnCleanup`、`Context[T]`（`Provide` / `UseContext`）、带竞态保护的异步 `Resource[T]`（`CreateResource` / `CreateManualResource`）、响应式表单校验 `Field[T]` / `Form` 与循环依赖防护。
- **零 VDOM Vapor 细粒度渲染器（`loom`）**：直接操作底层 `web.dom` 句柄，支持类型安全 HTML 标签 DSL（`Div`/`Span`/`Button`/`Input`/`Ul`/`Li`/`Label`/`A`/`Header`/`Section`/`Footer`/`P`/`H1` 等）、细粒度响应式属性/文本/Class/Style、事件绑定自动反注册、`InjectStyle`/`InjectScopedStyle`（引用计数去重与 Scope 自动清理）以及双向绑定（`ModelValue` / `ModelChecked`）。
- **细粒度控制流、Portal 与过渡动画**：
  - `Show` / `ShowWhen`：基于 Comment 锚点精确挂载/卸载，切换分支时自动销毁旧子树 `Scope`（零 `Effect` 与事件监听器泄漏）。
  - `Switch` / `MatchBranch`：多分支条件切换与 `fallback`，自动清理旧分支 `Scope`。
  - `For` / `ForReactive`：基于 LIS 的真正 Keyed 列表协调，新增、删除、重排、过滤时最小化 DOM 移动，并复用已有项的 `NodeId` 与 `Scope`。
  - `Portal(target, render)`：将子树挂载到任意目标 DOM 节点（如 `DocumentBody()` 或 `#modal-root`），同时保留当前 `Scope` 所有权与 `Context` 穿透，卸载时零泄漏清除。
  - `Transition(cond, enterClass, leaveClass, durationMs, render)`：进出 CSS 类名过渡动画，支持快速切回取消定时器与卸载后自动清理 `Scope`。
  - `ResourceView` / `Suspense`：配合 `Resource[T]` 声明式渲染 `Pending` / `Failed` / `Ready` 状态。
- **轻量路由**：支持 Hash（`#/path`）与完整 History（`PushState`/`ReplaceState`/`HistoryBack`/`HistoryForward`/`OnPopState`）模式、`FullPath`/`Query`/`QueryParams`、`:param` 参数匹配、`BeforeEach` 导航守卫（放行/取消/重定向，随 Scope 自动注销）与 `Link` 组件。
- **双端挂载、SSR 与水合入口**：`Mount`（浏览器挂载与无头测试）、`RenderToString`（零泄漏 SSR HTML 序列化）与 `Hydrate`（零重建客户端水合，原地复用预渲染 DOM 节点）。
- **零依赖 `.loom` SFC 编译器、开发服务器与脚手架**：
  - `scripts/loomc.mjs`：将类 Vue 3 Vapor 单文件组件 `.loom`（`<script>`、`<script setup name="..." props="...">`、`<template>`、`<style scoped>`）直接编译为零 VDOM `.lin` 源码，支持真正 `[data-v-<hash>]` 样式隔离、PascalCase 子组件标签与 `<slot />` 插槽、`{{ expr }}`、`:attr`、`:class-xxx`、`:style-prop`、`@event[.prevent][.stop]`、`v-model`、`v-show`、`v-if`/`v-else-if`/`v-else`、`v-for`+`:key`/`v-signal`。
  - `scripts/dev-server.mjs`：原生 Node HTTP 静态服务、SPA History 回退、`.loom`/`.lin` 变更监听自动 `loomc` + `lin build --target js-none`、内置 `/__loom/lin-web.mjs` 桥接路由（自动定位 `.lin/deps/web`）与 SSE Live Reload（`/__loom_reload`）。
  - `scripts/create-loom-app.mjs`：基于 `templates/starter/` 一键生成新项目脚手架并预编译 `.loom`。

### 快速创建 `.loom` 应用

```bash
node scripts/create-loom-app.mjs ./my-app --name my_app
cd my-app
lin test --no-cache
lin build --target js-none -o dist/my_app.mjs
node ../scripts/dev-server.mjs --root . --entry . --out dist/my_app.mjs --port 5173
```

### 依赖说明

- [`lin-community/web`](https://github.com/lin-community/web)（`^0.2.0`）— 浏览器 Web API 绑定、通用挂载加载器与原生无头 DOM/SSR 运行时，使用 Lin `0.19.2` 验证。

### 交互与调试

- `ListenScoped` 随作用域清理监听器。`FocusOnMount` 负责挂载聚焦和销毁时恢复焦点，`DialogFocus` 还会在单根弹窗的首尾控件间循环 Tab。
- `AnimateLayout` 在同步更新前后测量具备稳定 id 的元素，用位移差实现移动动画。
- 带 key 的列表可以在 `v-signal` 旁声明 `v-equal="SameRow"`，生成 `ForReactiveBy`。比较函数返回 true 时跳过该条目的 Signal 写入。
- `KeyedNodeStats()` 返回各个带 key 列表累计挂载、复用、移除和移动的根节点数量。`reactivity.OnAfterFlush` 可在一轮更新完成后读取 `SignalWriteCount()`、`EffectRunCount()` 和活动资源数量。
- `--static` 仅提供已有静态文件，适合验证最终构建产物。

### 本地检查与构建

```bash
lin fmt --check
lin check --deny-warnings
lin test --no-cache
lin build --target js-none -o .lin/loom.mjs

# 启动零依赖开发服务器（默认开启 SSE 自动刷新与 --sourcemap 源码映射，可传 --no-sourcemap 关闭）
node scripts/dev-server.mjs --root examples/todomvc --entry examples/todomvc --out dist/todomvc.mjs --port 5173

# 开启 Source Map v3（产出内嵌 sourcesContent 的 .mjs.map，支持浏览器 DevTools 直接对 .lin 源码打断点）
# （也可在 lin.toml 的 [package] 下配置 `sourcemap = true`）
lin build --target js-none --sourcemap -o .lin/loom.mjs
```

### TodoMVC 综合示例

参见 [`examples/todomvc`](examples/todomvc/)，完整演示 TodoMVC + 统计面板 + Hash 路由过滤，并附带 Native 无头单测与真实 Chrome `js-none` E2E 脚本。

## License

[Apache-2.0](LICENSE)
