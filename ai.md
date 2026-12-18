# AI 开发日志：Starlight `<FileTree>` 移植 Docusaurus 的问题与解决方案

> 项目：`docusaurus-plugin-file-tree`（E:\Desktop\file-plugin）
> 源组件：`@astrojs/starlight/dist/user-components/FileTree.astro`
> 目标环境：Docusaurus **3.10.2**（开发时最新版）+ preset-classic；测试站 React 18、实际站点 React 19
> 日期：2026-12

---

## 一、方案调研阶段的问题

### 问题 1：组件如何注入 MDX 全局作用域？

**问题**：Docusaurus 没有"全局注册 MDX 组件"的官方插件钩子（`remarkPlugins` 只能通过内容插件的配置项由用户手动传入），如何让 `<FileTree>` 在所有 MDX 中免 import 使用？

**排查/验证过程**：
- 查阅 Docusaurus 源码 `packages/docusaurus/src/webpack/aliases/index.ts`，确认主题别名机制：
  - `loadThemeAliases()` 收集**所有**定义了 `getThemePath()` 的插件（插件和主题是同一机制）；
  - 别名栈顺序：`preset plugins → preset themes → plugins → themes → site(src/theme)`，后加载者遮蔽先加载者；
  - 第二个提供者遮蔽第一个时，自动创建 `@theme-init/X` 指向**最底层**的原始实现；
  - `@theme/X` 永远指向最顶层实现，`@theme-original/X` 指向最顶层的**插件级**提供者；
- 确认 theme-classic 的 `MDXContent` 通过 `import MDXComponents from '@theme/MDXComponents'` 把组件表传给 `MDXProvider`，编译后的 MDX 从该上下文解析组件。

**最终方案**（初版方案见下文"演进"，因多插件冲突被取代，详见 §七）：
插件实现 `getThemePath()` 返回 `src/theme`，提供 `theme/MDXContent/index.js`——包装 theme-classic 的 MDXContent，在外层嵌套只含 `{FileTree}` 的 `MDXProvider`：

```js
import React from 'react';
import {MDXProvider} from '@mdx-js/react';
import MDXContent from '@theme-init/MDXContent';
import FileTree from '../../components/FileTree.js';

function FileTreeMDXContent(props) {
  return React.createElement(MDXProvider, {components: {FileTree}},
    React.createElement(MDXContent, props));
}
export default FileTreeMDXContent;
```

**演进记录**：初版是官方"主题增强器"模式——提供 `theme/MDXComponents/index.js` 合并 `{...@theme-init/MDXComponents, FileTree}`。该方案在单插件站点工作正常，但在多插件站点会与同样提供 `MDXComponents` 的插件互相遮蔽（§七），故改为上述 `MDXContent` 包装 + `MDXProvider` 嵌套合并。

**踩坑记录**：
- theme-classic 安装包里**没有** `theme/` 目录，实际组件在 `lib/theme/`（`getThemePath()` 返回 `'../lib/theme'`，相对 `lib/` 解析）；
- `@theme-init/X` 只在**发生遮蔽**时才创建——若某个组件全站只有一个提供者，对应的 `@theme-init/X` 别名不存在，引用它会 `Can't resolve`（我们退出 `MDXComponents` 供给后，`@theme-init/MDXComponents` 在普通站点消失，`FileTree.js` 因此改用 `@theme/MDXComponents`，见 §七）；
- 插件顺序要求仍然存在：本插件须排在 theme-classic 之后（`preset-classic` + `plugins: [...]` 天然满足），否则 `@theme-init/MDXContent` 会指向自己导致循环引用。

### 问题 2：MDX 子节点无法直接转换为 hast

**问题**：原版 Starlight 在服务端拿到的是 **HTML 字符串**（`Astro.slots.render`），用 `satteri` 解析成 hast 后处理。Docusaurus 中 `<FileTree>` 拿到的是 **React 子节点**，需要转换成 hast 才能复用处理器。

**实测确认**（用 `@mdx-js/mdx` 编译样例验证）：
- `<FileTree>` 本身从 `props.components` 解析 → 注入方案有效；
- 列表等 markdown 元素编译为 `_components.ul` / `_components.li` → 在 theme-classic 下这些是**函数组件**（`MDXUl`/`MDXLi`/`MDXCode`/`MDXA`...），不是原生 `ul`/`li` 标签；
- 函数组件不透明，无法在运行时静态得知它渲染成什么标签 → 无法直接遍历成树；
- 子元素类型在 `_createMdxContent` 求值时就已绑定，在 `FileTree` 内部嵌套 `MDXProvider` 覆盖 `ul`/`li` **无效**（验证过，此路不通）；
- 备选方案被否决：
  - `renderToStaticMarkup` + HTML 解析：需要把 `react-dom/server` 和解析器打进客户端包；
  - 构建期 remark 插件：Docusaurus 没有全局注入 remark 插件的钩子，只能 hack `configureWebpack` 篡改其他插件的 loader options，脆弱且会漏掉后加载的内容插件。

**解决方案**：**恒等映射（identity map）**
从**实际生效的** `@theme/MDXComponents` 组件表拿到 `MDXUl`、`MDXLi` 等函数引用，建 `Map<组件引用, 原生标签名>`；转换 React 树时：
- 字符串类型（`strong`/`em`/`p` 等未被覆盖的）→ 直接当原生元素；
- 函数类型且在映射表中 → 还原为 `ul`/`li`/`code`/`a` 等原生标签参与处理；
- 未知函数组件（admonition、用户自定义组件）→ 保留为 `component` 节点，处理后**原样重新渲染**，不崩溃不丢失。

用"活动表"而非"最底层表"的原因：子节点正是由活动表创建的，引用必然一致；即使某插件替换了 `ul`/`li`，映射与子节点也同步（表里没有的键会退化为原生字符串类型，同样一致）。swizzle 场景下 `@theme` 别名两侧解析到同一文件，恒等关系依然成立。

### 问题 3：Astro 专属部分需要替换

| Astro/Starlight 原实现 | Docusaurus 适配 |
| --- | --- |
| `Astro.slots.render('default')` | React 子节点 → hast 转换 |
| `satteri`（Rust/WASM HTML 解析器） | 不再需要，直接操作树 |
| `Astro.locals.t('fileTree.directory')` i18n | `directoryLabel` prop，默认 `'directory'` |
| `AstroError` | 普通 `Error`（构建期抛出，文案保持一致） |
| `--sl-*` 设计令牌 | Infima `--ifm-*` 变量（自动适配明暗主题） |
| `<starlight-file-tree>` 自定义元素、`data-pagefind-ignore` | `<div class="file-tree">` |

---

## 二、实现阶段的问题

### 问题 4：图标 SVG 片段解析失败（2/277）

**现象**：`scripts/generate-icons.mjs` 报错 `Unparsable SVG fragment region: "<path fill-rule=\"evenodd\" d=\"M18.7 1.8 ..."`。

**根因**：正则只匹配自闭合写法 `<path .../>`，但 Starlight 的 `Icons.js` 里有 2 个图标（`pkl`、`npm`）使用显式闭合写法 `<path ...></path>`。

**解决**：正则扩展为两种形式都接受：

```js
/<([a-zA-Z][\w-]*)((?:\s+[\w-]+=(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>\s*<\/[a-zA-Z][\w-]*>)/
```

### 问题 5：单元测试 2 处断言失败（实现无误，断言写错）

1. **注释文本带前导空格**：`' this is a comment'` 而非 `'this is a comment'`。
   - 核对原版源码：当行首不是纯文本时（如 `- **file.ts** 注释`），处理器直接把后续节点放进 comment span，**保留原始空格**——这正是视觉上需要的间隔。原版行为如此，修正断言。
2. **校验错误消息格式**：实际是 ``found the following element: `<p>` ``（尖括号在反引号内），测试正则写成了 `` `p` ``。修正正则；同时把错误信息末尾的链接改回原版 Starlight 文档地址。

### 问题 6：测试站构建失败——broken links

**现象**：webpack 编译和 SSG 渲染都成功，最后报 `Docusaurus found broken links! -> linking to /`。

**根因**：测试站设了 `pages: false`（没有首页），但 classic 预设默认导航栏 brand 链接到 `/`。与 FileTree 无关。

**解决**：测试站 `onBrokenLinks: 'ignore'`（真实站点应保留 `throw` 并配置首页）。

---

## 三、核心问题：客户端水合失败（SSG 正常、浏览器报错）

### 现象

- `docusaurus build` 成功，静态 HTML 中 FileTree 结构、图标**完全正确**（服务端渲染正常）；
- 浏览器打开页面后 console 三连错：
  1. 自检模块：`[docusaurus-plugin-file-tree] <FileTree> is not registered in MDXComponents...`
  2. `Error: Expected component 'FileTree' to be defined`（`_missingMdxReference`）
  3. React hydration mismatch（minified error #423）

即：**服务端拿到了 FileTree，客户端的 MDX 组件表里却没有**。

### 排查过程（含弯路）

1. **对比 client/server bundle**：确认我们的代码在客户端包里存在（错误文案、`directoryLabel` 都能搜到）→ 排除"没打进包"。
2. **minified 模块静态分析**（弯路）：手工写正则提取 webpack 模块工厂，多次因**正则跨模块边界**读错内容（把相邻模块的代码当成目标模块），得出过错误结论。教训：压缩产物上做静态分析，模块边界必须用精确的 `id(params){...}` 匹配，且要验证首尾特征。
3. **复现 `loadThemeAliases`**（关键转折）：写脚本在 Node 里直接调用 `@docusaurus/core` 的 `loadThemeAliases`，打印别名映射——结果**完全正确**（`@theme/MDXComponents` → 我们的文件，`@theme-init/MDXComponents` → theme-classic）。说明问题不在别名，而在模块执行阶段。
4. **给自检模块插桩**（决定性一步）：原 `check-registration.js` 的 `catch` **把真实异常吞掉了**，只打印自己的提示语。改为输出 `err.message` 后立刻拿到真凶：

   ```
   ES Modules may not assign module.exports or exports.*, Use ESM export syntax, instead: 8521
   ```

### 根因

模块 8521 是我们的 `react-to-hast.js`（CJS，`module.exports = {...}`），却被 webpack 当作 **ES 模块**执行：

1. Docusaurus 的 babel 配置包含 `@babel/plugin-transform-runtime`（`useESModules: auto`，以 babel-loader 的 caller 能力为准）；
2. 我们代码里的 `for...of` 等语法需要运行时 helper，babel 注入的是 **ESM `import`** 形式的 `@babel/runtime/helpers/*`；
3. 于是产物变成「文件里同时有 `import` 和 `module.exports`」→ webpack 判定为 harmony 模块 → 运行时执行 `module.exports = ...` 直接抛错；
4. **webpack 模块缓存掩盖了错误**：factory 抛错后模块对象仍留在缓存中（`exports` 为初始 `{}`），后续所有 `require` 拿到空对象**不再重抛**——所以表象是"组件表是空的"，而不是明显的报错。

**为什么服务端正常**：client/server 两个编译目标的 babel 产物不同（客户端按浏览器 targets 转换更多），服务端产物没有触发该冲突；再叠加第 4 点缓存行为，最终只在浏览器端暴露。

### 排查过程中的衍生知识

- **`excludeJS` 无法靠改包名规避转译**：其逻辑是"路径含 `node_modules` 且不匹配 docusaurus 包名才排除"——本插件经 Junction/symlink 安装后 webpack 解析到真实路径（不含 `node_modules`），**总是会被 babel 转译**。因此"把包名里的 docusaurus 去掉"不是可靠解法。
- Docusaurus 会转译"路径中带 docusaurus 字样"的 node_modules 包（社区插件常靠这个规则使用 JSX），CJS 文件在此规则下与 transform-runtime 注入的 ESM import 冲突是通用陷阱。

### 解决方案

**所有会被 webpack 打包的源文件改为纯 ESM**（ESM import 与注入的 helper import 天然一致，babel 转不转都正确）：

| 文件 | 处理 |
| --- | --- |
| `src/lib/*.js`、`src/theme/**`、`src/components/**`、`src/check-registration.js` | `module.exports`/`require` → `export`/`import`（导入路径带显式 `.js` 扩展名） |
| `src/lib/package.json`（新增 `{"type":"module"}`） | 让 **Node** 把 `src/lib` 下的 `.js` 当 ESM 解析（单元测试需要） |
| `src/index.js`（插件入口） | **保持 CJS**——只在 Node 侧加载、从不被打包，避免 ESM 插件入口在旧 Node 上 `require(esm)` 的兼容风险 |
| `test/processor.test.js` → `.mjs` | Node 测试文件改用 ESM `.mjs` + 动态导入 |
| `scripts/generate-icons.mjs` 输出 | 生成的 `icons-data.js` 改为 `export const ...` |

改完后：客户端 console **零错误**，水合正常，明暗主题渲染均验证通过。

---

## 四、其他调试经验

1. **不要吞异常**：自检代码 `catch` 后只打印自己的提示，把真正的 `err.message` 丢掉了，让排查多绕了一大圈。插桩阶段务必把原始异常带出来。
2. **SSG 通过 ≠ 客户端通过**：Docusaurus 构建只验证服务端渲染；水合问题必须起服务开浏览器看 console（`docusaurus serve` + 浏览器，或 dev 模式的未压缩产物更易读）。
3. **后台进程超时**：`docusaurus serve` 放后台要给足 timeout，否则验证到一半进程被 SIGTERM 杀掉。
4. **验证暗色模式**：浏览器里点颜色切换按钮用合成 `.click()` 可能不触发 React 事件，直接 `document.documentElement.setAttribute('data-theme','dark')` 更可靠（Infima 变量按该属性切换）。
5. **代码模式环境没有 `setTimeout`**：需要等待时用浏览器工具自带的 `wait({delayMs})`；页面上下文内则可用 `window.setTimeout`。
6. **实验必须隔离**：排查"动画不生效"时，上一轮为验证 preventDefault 而**遗留的原生监听器**污染了下一轮实验，险些得出错误结论。每轮实验前重新加载页面、移除此前挂载的监听器。
7. **假事件调用真实函数体**：无法给模块内部插桩时，用 `{target, preventDefault}` 假事件直接调用 React props 里的原始 handler（`props.onClick(fakeEvent)`），可以完整观察其分支走向、异常与副作用——本次靠它把嫌疑从"handler 没跑"缩小到"handler 跑了但走了瞬时分支"。
8. **压缩产物静态分析的正则必须锚定模块边界**（见 §三弯路2）。

---

## 五、最终验证结果

| 验证项 | 结果 |
| --- | --- |
| 单元测试（`npm test`，node:test） | **12/12** 通过（处理器移植、类型映射、校验错误、React 往返、ASCII 生成含期望输出精确断言） |
| `docusaurus build`（3.10.2 + preset-classic） | 测试站与实际站点均成功，SSG HTML 结构与 Starlight 输出一致 |
| 客户端水合 | 两站 console 零错误（favicon 404 除外） |
| **多插件共存**（实际站点） | 临时文章同页渲染 `<FileTree>` + quiz 测验题，零错误；验证后临时文章已删除并重建恢复 |
| **复制按钮** | 点击后文本与期望 ASCII 输出逐字一致；按钮样式/图标动画与代码块一致 |
| **展开/收起动画** | 状态机实测：250/300ms 时长、动画中途可反向、`.closing` 类管理正确；三角 ▸/▾ 双向旋转 |
| **`.25s` 环境修复** | 实际站点（cssnano 压缩单位）动画时长正确解析为 250/300ms |
| 视觉（亮/暗） | 嵌套折叠、seti 图标、高亮、注释、占位、行内代码、链接全部正常；Infima 变量自动切换 |

---

## 六、复现 CJS/ESM 水合问题的最小用例（供后人参考）

若在 Docusaurus 插件中写 **CJS 文件**且语法会触发 babel helper（`for...of`、展开、类等），客户端会以"组件/模块内容为空"这种迷惑形式失败：

```js
// ❌ 打包进客户端的插件文件不要用 CJS
'use strict';
for (const x of items) { ... }
module.exports = {something};
```

```js
// ✅ 打包进客户端的文件用纯 ESM；Node 侧入口可保留 CJS
export function doSomething(items) {
  for (const x of items) { ... }
}
```

定位此类问题的最快路径：在可疑模块的加载处打印 **被 catch 的原始异常**，而不是自己拼接的提示语。

---

## 七、插件冲突：MDXComponents 互相遮蔽 → 改用 MDXProvider 嵌套合并

**问题**：用户实测与实际站点的 `quiz-plugin` 冲突。该插件同样提供 `theme/MDXComponents/index.js`（spread `@theme-init/MDXComponents` 后加入 7 个测验组件）。两者互相遮蔽——谁后加载谁生效，另一方的**全部组件**丢失（我们的配置中 quiz 在前、file-tree 在后 → quiz 的组件表被顶掉）。这是 Docusaurus 官方文档记载的限制："两个插件同时提供同一主题组件不会叠加"。

**被否决的思路**：继续占用 `MDXComponents` 但合并更多层——别名系统只有 `@theme`（最顶层）、`@theme-original`（最顶层插件提供者）、`@theme-init`（最底层），**中间层不可达**，无法通用合并；若被后加载者遮蔽，自己就彻底失效。

**解决方案（已实测）**：**不再占用 `MDXComponents`**，改为包装 `theme/MDXContent` 并在外层嵌套 `MDXProvider`：

- `@mdx-js/react` 的 `MDXProvider` 会把组件与**外层上下文合并**（源码 `lib/index.js`：`return {...contextComponents, ...components}`）；
- 链路：我们的 `MDXProvider {FileTree}`（外层）→ theme-classic 的 `MDXContent` → `MDXProvider {quizMap 或 TCMap}`（内层，合并外层）→ 编译后的 MDX 读到 `{FileTree, ...活动表}`——**双方组件同时生效，与加载顺序无关**；
- 同理，若另一插件也包装 `MDXContent`，嵌套合并依然成立（各自用 `@theme-init/MDXContent` 指向 theme-classic）。

**连带修改**：
1. 删除 `theme/MDXComponents/index.js`（冲突源），新增 `theme/MDXContent/index.js`；
2. `FileTree.js` 恒等映射的表从 `@theme-init/MDXComponents` 改为 `@theme/MDXComponents`——我们退出 MDXComponents 供给后，普通站点只剩一个提供者、**不再发生遮蔽、`@theme-init/MDXComponents` 别名消失**，引用它会直接 `Can't resolve` 构建失败（测试站复现）；且"活动表"本来就更正确（见 §一问题2）；
3. `check-registration.js` 改为校验 `@theme/MDXContent` 是否带 `__fileTreePlugin` 标记（包装层被遮蔽时给出指引性警告）。

**验证**：实际站点临时文章同页渲染两插件组件（截图留证）、浏览器零错误；构建通过；临时文章删除后重建恢复。`image-viewer`、`toc-mobile` 无 theme 目录，不受影响。

**经验**：Docusaurus 里"往全局表里加东西"（遮蔽整个组件表）与"往上下文里加东西"（嵌套 Provider 后者合并）是两种截然不同的组合语义——多插件共存必须选后者。

---

## 八、复制按钮与 ASCII 文本生成

**功能**：悬浮文件树右上角出现复制按钮（样式复刻代码块），点击复制纯文本 ASCII 目录树——`**高亮**`、`` `行内代码` `` 等样式一律剥离、保留行内注释、跳过空目录的合成 `…` 占位行。文本由 `src/lib/to-ascii.js` 从处理后的树生成（单根裸写为表头，子级 `├── └── │` 连接），单元测试以用户给出的期望输出做逐字断言。

**踩坑 1：测试数据结构错误（处理器行为正确）**
测试里把嵌套条目直接写成 `li > li`（缺 `ul` 包裹）。markdown 产出的嵌套列表必然是 `ul > li`，处理器遇到无 `ul` 的子项会走"无子树"分支，把它们整体塞进 comment span——表现为"整棵树的文本挤成一行 + 到处是 `…` 占位"。修正测试数据（嵌套用 `list()` 包裹）后通过。垃圾进垃圾出，但排查时先怀疑了 to-ascii，绕了一圈。

**踩坑 2：按钮图标不居中（两层原因）**
1. 文件树通用规则 `.file-tree svg { margin-inline: 0.25rem 0.375rem }` 泄漏到按钮内绝对定位的 SVG → 被右推 4px → 图标规则加 `margin: 0` 重置；
2. 对勾图标 `left: 50%` 计算值竟是 `0`——**cssnano 把我们的规则与 Docusaurus 原生同内容规则（`.copyButtonSuccessIcon`）合并并前移**，同特异性下后写的 `left: 0` 反而胜出。**教训：依赖"同特异性规则的源码顺序"在压缩后不可靠**（mergeRules 可能重排）。修复：提高特异性 `.file-tree .copy-button .copy-button-success-icon`（0,3,0），与顺序无关；顺带把同样存在顺序依赖的根列表重置加固为 `.file-tree>ul:first-of-type`。

**验证**：四边间距测量（剪贴板图标 ±0.01px、对勾缩放态 6.01px 四边对称）、点击后 `writeText` 收到的文本与期望逐字一致。

---

## 九、展开/收起动画与三角标志

**技术约束**：原生 `<details>` 关闭时内容**立即从渲染中移除**，CSS 无法动画"收起"方向；原生 `::marker` 的内容切换也不可动画。

**方案**：
- **高度动画**：容器级事件委托（`closest('summary')`，无 per-node ref、水合安全）→ `preventDefault` 拦截原生切换 → Web Animations API 对嵌套列表做高度过渡（动画期间 `overflow: hidden` 裁剪子项）→ **动画结束后才改 `open` 属性**；
- **中途反转**：`WeakMap` 记录当前方向（'opening'/'closing'），动画中再点 = 平滑反转，而不是双重切换；
- **三角标志**：隐藏原生 marker（三引擎：`list-style: none`、`::-webkit-details-marker {display:none}`、`::marker {content:''}`），用 `summary::before` 边框自绘三角，`rotate(0° ↔ 90°)`；收起时 `open` 要等动画结束才移除，若只靠 `[open]` 选择器三角会滞后——JS 在收起开始时给 `details` 挂 `.closing` 类，CSS 用 `details[open]:not(.closing)` 让三角**立即**开始旋转；
- **时长单一来源**：CSS 变量 `--file-tree-toggle-open`（300ms）/ `--file-tree-toggle-close`（250ms），JS 高度动画与 CSS 旋转读同一组变量，用户可覆盖；
- `prefers-reduced-motion: reduce` → 直接瞬时切换且禁用旋转过渡；禁用 JS → 回退原生瞬时切换（渐进增强）。

**验证**：状态机逐步断言（初始/收起中/反转中/反转结束/收起结束/展开中/展开结束的 `open`、动画数、class），中途反转落在正确状态；三角矩阵值证实双向旋转中（收起中 ≈42°、展开中 ≈28°）。

---

## 十、CSS 时间单位陷阱：cssnano 把 `250ms` 压成 `.25s`

**现象**：实际站点实测"没有高度动画，只有三角图标动画"；测试站一切正常。

**排查**（隔离实验，见 §四经验6/7）：
1. React props 里 `onClick` 在、console 无错误 → handler 已接线；
2. 用假事件直接调用真实 handler → 副作用齐全（动画创建、`.closing` 挂上）但 **120ms 内动画消失、状态收敛为瞬时** → `animation.onfinish` 提前触发 → 时长太短；
3. 读 CSS 变量计算值：**实际站点 `.3s`/`.25s`，测试站 `300ms`/`250ms`**——同一份源码，两站 cssnano 版本不同，前者做了时间单位压缩（`convertValues`，`.25s` 比 `250ms` 短）。

**根因**：JS 用 `parseFloat('.25s') = 0.25` → WAAPI 动画时长 **0.25 毫秒** → 瞬间完成 = "没有动画"；而纯 CSS `transition` 原生理解 `.25s` → 三角正常旋转。**症状与"只有三角有动画"完全吻合**。

**修复**（`FileTree.js`）：

```js
function parseCssTimeMs(value) {
  const text = String(value).trim();
  if (!text) return NaN;
  const number = parseFloat(text);
  if (!Number.isFinite(number)) return NaN;
  return text.endsWith('s') && !text.endsWith('ms') ? number * 1000 : number;
}
// 合理性区间兜底：50–5000ms 之外一律回退默认值（300/250）
```

**验证**：实际站点（`.25s` 环境）收起动画 duration=**250**、展开=**300**，全程可见、零错误；测试站同步重建。

**经验**：
- **JS 读 CSS 时间值必须按单位解析**，`parseFloat` 只对 `ms` 结尾碰巧正确；
- 压缩器行为（cssnano 版本）会随站点 lockfile 不同而不同——**单站通过不等于另一站通过，关键数值要在目标环境实测**；
- 症状拆解很有信息量："JS 驱动的没动、CSS 驱动的动了"直接指向两端对同一 CSS 值的解析差异。

---

## 十一、安装方式的最终决策：纯手动

**问题背景**：
1. 文档曾出现本机绝对路径（`E:\Desktop\file-plugin`），没有普遍性；
2. `file:` 依赖默认是软链/绝对路径（`files` 字段对软链不生效），换机器或 GitHub Actions 上直接 `ENOENT` 失败；`--install-links`、tarball、pnpm/yarn 各家行为不一且均依赖命令行。

**决策（当前 README 状态）**：安装只保留**纯手动**，零命令行、跨机器可用：

1. 文件管理器把整个插件文件夹复制进站点仓库（如 `plugins/docusaurus-plugin-file-tree/`，排除其 `node_modules`）；
2. `docusaurus.config.js` 用**相对路径字符串**注册：`plugins: ['./plugins/docusaurus-plugin-file-tree']`（解析机制见 §十二）；
3. 随仓库提交 → `git clone` 即可用，CI 零额外配置（曾实测 `npm ci` + `build` 全流程通过）。

**经验**：面向他人的文档要避免本机特有路径；安装方式应优先选"随仓库即可迁移"的方案（复制源码 + 路径引用）。曾实测的 `file:`/`--install-links`/tarball 方案已从 README 全部移除，仅在此留档说明取舍原因。

---

## 十二、问答：`plugins: ['./plugins/docusaurus-plugin-file-tree']` 相对路径字符串写法

**问题**：能否不用 `path.resolve(__dirname, '...')`，直接写相对路径字符串？

**结论**：**可以**，已独立构建实测通过，README 以字符串写法为准。

**源码依据**（`packages/docusaurus/src/server/plugins/configs.ts`）：

```ts
// loadPluginConfigs():
const pluginRequire = createRequire(siteConfigPath);   // 基准 = 配置文件路径

// normalizePluginConfig():
// plugins: ["./plugin"]
if (typeof pluginConfig === 'string') {
  const pluginPath = pluginRequire.resolve(pluginModuleImport);  // 相对配置文件目录解析
  ...
}
```

即 Docusaurus 对插件字符串执行 `createRequire(siteConfigPath).resolve(...)`：
- `./plugins/...` 相对**配置文件所在目录**解析——与 `path.resolve(__dirname, ...)` 基准完全相同（`siteDir` 就是配置文件目录）；
- 顺带也会走 Node 的模块解析（目录 → `package.json` 的 `main` → `src/index.js`，随后 `plugin.path = dirname(entry)`），结果与 `path.resolve` 指向同一插件文件夹；
- 裸包名（`'docusaurus-plugin-file-tree'`）则从配置目录向上查 `node_modules`。

**两种写法的差异（仅风格层面）**：
- 官方文档示例用 `path.resolve(__dirname, ...)` 是 CJS 配置的习惯写法，不是硬性要求；
- ESM 配置（`docusaurus.config.mjs` / `"type": "module"`）中没有 `__dirname`，字符串写法无需 `fileURLToPath(import.meta.url)` 转换，**更简洁、跨 CJS/ESM 通用**——`path.resolve` 作为等价备选。
