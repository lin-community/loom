# loom

Zero-VDOM fine-grained reactive web UI framework for [Lin](https://github.com/linlang-dev/lin), inspired by Vue 3 Vapor Mode.

面向 [Lin](https://github.com/linlang-dev/lin) 的零 VDOM 细粒度响应式 Web UI 框架，灵感源自 Vue 3 Vapor Mode。

[English](#english) | [简体中文](#简体中文)

---

## English

### Features

- **Signals Reactivity (`loom.reactivity`)**: Platform-independent, reflection-free `Signal[T]`, lazy glitch-free `Computed[T]` (diamond-safe), `Effect` / `Watch`, nested `Batch`, `Untrack`, hierarchical `Scope` / `OnCleanup`, and cycle guards.
- **Zero-VDOM Vapor Renderer (`loom`)**: Compiles directly to real DOM node operations (`web.dom`) with fine-grained reactive bindings (`DynText`, `DynAttr`, `DynClass`, `DynStyle`, `DynValue`, `DynChecked`, `DynDisabled`), automatic event listener cleanup on `Scope` disposal, and two-way bindings (`ModelValue` / `ModelChecked`).
- **Control Flow**:
  - `Show(cond, render, fallback)` / `ShowWhen(cond, render)` with Comment anchors and automatic branch `Scope` teardown.
  - `For(items, keyFn, render)` / `ForReactive(items, keyFn, render)` with true keyed list reconciliation (LIS minimal DOM moves, full `NodeId` & `Scope` reuse for retained keys).
- **Lightweight Router**: `CreateHashRouter()` / `CreateHistoryRouter()`, reactive `Path()` / `IsActive()` / `Match()` / `Param()`, `:param` and `*` matching, and `Link()`.
- **Unified Browser & SSR Entry**: `Mount(container, render)` for live apps (`--target js-web`) and `RenderToString(render)` for zero-leak headless SSR & testing.

### Dependencies

> **Note**: During local development, `lin.toml` references the sibling package `web = { path = "../web" }`. Before publishing to the Lin Package Index, switch it to `lin-community/web`.

### Development & Verification

```bash
lin fmt --check
lin check --deny-warnings
lin test --no-cache
lin build --target js-web -o .lin/loom.mjs
```

### TodoMVC Example

See [`examples/todomvc`](examples/todomvc/) for a complete TodoMVC + statistics panel + Hash router filter (`#/all`, `#/active`, `#/completed`) with both headless native tests and real headless Chrome E2E verification (`node examples/todomvc/e2e.mjs`).

---

## 简体中文

### 核心特性

- **Signals 响应式内核（`loom.reactivity`）**：平台无关、零反射的 `Signal[T]`、懒求值且菱形依赖 glitch-free 的 `Computed[T]`、`Effect` / `Watch`、嵌套 `Batch`、`Untrack`、树形 `Scope` / `OnCleanup` 自动清理与循环依赖防护。
- **零 VDOM Vapor 细粒度渲染器（`loom`）**：直接操作底层 `web.dom` 句柄，支持类型安全 HTML 标签 DSL（`Div`/`Span`/`Button`/`Input`/`Ul`/`Li`/`Label`/`A`/`Header`/`Section`/`Footer`/`P`/`H1` 等）、细粒度响应式属性/文本/Class/Style、事件绑定自动反注册与双向绑定（`ModelValue` / `ModelChecked`）。
- **细粒度控制流**：
  - `Show` / `ShowWhen`：基于 Comment 锚点精确挂载/卸载，切换分支时自动销毁旧子树 `Scope`（零 `Effect` 与事件监听器泄漏）。
  - `For` / `ForReactive`：基于 LIS 的真正 Keyed 列表协调，新增、删除、重排、过滤时最小化 DOM 移动，并复用已有项的 `NodeId` 与 `Scope`。
- **轻量路由**：支持 Hash（`#/path`）与 History（`/path`）模式、`:param` 参数匹配、响应式当前路径与 `Link` 组件。
- **双端统一入口**：`Mount`（浏览器挂载与无头测试）与 `RenderToString`（零泄漏 SSR HTML 序列化）。

### 依赖说明

> **提示**：本地开发阶段 `lin.toml` 使用 `web = { path = "../web" }`；正式发布到 Lin 包索引时请切换为 `lin-community/web`。

### 本地检查与构建

```bash
lin fmt --check
lin check --deny-warnings
lin test --no-cache
lin build --target js-web -o .lin/loom.mjs
```

### TodoMVC 综合示例

参见 [`examples/todomvc`](examples/todomvc/)，完整演示 TodoMVC + 统计面板 + Hash 路由过滤，并附带 Native 无头单测与真实 Chrome `js-web` E2E 脚本。

## License

[Apache-2.0](LICENSE)
