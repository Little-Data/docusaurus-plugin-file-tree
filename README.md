# docusaurus-plugin-file-tree

将 **Astro Starlight** 的 [`<FileTree>`](https://starlight.astro.build/components/file-tree/) 组件移植、适配到 **Docusaurus**（在最新的 Docusaurus **3.10.2** 上测试通过）的插件。

安装后无需任何 import，即可在 Markdown/MDX 中直接书写带图标的文件目录树：

```mdx
<FileTree>
- src/
  - components/
    - FileTree.js
    - styles.css
  - index.js
- package.json
- README.md 项目说明
</FileTree>
```

渲染效果与 Starlight 一致：目录可折叠、seti 风格文件图标、行内灰色注释、`**高亮**` 文件、`...` 占位条目。

<img src="./img/屏幕截图 2026-12-18 002635.jpg#gh-light-mode-only">
<img src="./img/屏幕截图 2026-12-18 002652.jpg#gh-dark-mode-only">

## 特性

- **完整的 Starlight 语法**：目录（`名称/` 或含子列表）、注释、`**高亮**`、`...`/`…` 占位符、按文件名/扩展名匹配的 150+ seti 图标
- **零运行时依赖**：不引入 HTML 解析器（parse5/satteri）、不引入 `react-dom/server`，处理器为纯 JS 移植
- **自动适配主题**：样式基于 Infima CSS 变量（`--ifm-*`），明/暗模式与站点主色自动生效
- **与 theme-classic 无缝协作**：能识别 theme-classic 对 `ul`/`li`/`code`/`a`/`img` 等 MDX 组件的包装，未知组件原样保留渲染
- **不与其他插件冲突**：不占用 `MDXComponents` 全局组件表（多插件同时提供会互相遮蔽），而是通过嵌套 `MDXProvider` 合并注入，与注册全局组件的插件同页共存、顺序无关。
- **平滑展开/收起动画**：目录切换有高度过渡（Web Animations API），三角标志 ▸/▾ 同步旋转，动画中途可反向切换；时长由 `--file-tree-toggle-open`（默认 300ms）/ `--file-tree-toggle-close`（默认 250ms）控制，JS 与 CSS 读取同一组变量保持同步；尊重 `prefers-reduced-motion`，禁用 JS 时回退为原生切换
- **一键复制**：悬浮文件树右上角显示复制按钮（样式与代码块一致），复制结果为纯文本 ASCII 目录树——不含 `**高亮**`、`` `行内代码` `` 等任何样式标记，保留行内注释
- **构建期校验**：内容不是单个 `<ul>` 列表时，在构建阶段抛出与原版一致的清晰错误

## 要求

- Docusaurus **3.x**（基于 3.10.2 开发验证）
- `@docusaurus/theme-classic`（通常已通过 `preset-classic` 安装）——插件需要包装其 `MDXContent` 并读取其 `MDXComponents` 组件表，必须依赖它
- React 18 / 19

## 安装

本插件采用**纯手动安装**：不执行任何包管理器命令。

### 第 1 步：复制插件文件夹到站点仓库

用文件管理器把**整个插件文件夹**复制到站点仓库内，仅需下面有注释的部分文件/文件夹，放入 `plugins/docusaurus-plugin-file-tree`：

```text
<站点仓库>/
├── plugins/
│   └── docusaurus-plugin-file-tree/   ← 本插件（整个文件夹）
│       ├── package.json               #   必需，插件入口为其中的 src/index.js
│       └── src/                       #   全部功能代码
├── docusaurus.config.js
└── package.json
```

> - 复制时**排除**插件目录自身的 `node_modules/`（若存在）；
> - **不要**放进站点的 `node_modules/`——它会被 `npm install` 清理，也不会随仓库提交；
> - **不要**用 `file:` 或绝对路径写进站点 `package.json` 的 `dependencies`——本机路径在其他机器和 CI 上不存在，会导致 `npm ci` 直接失败。

### 第 2 步：在 docusaurus.config.js 中注册

```js
/** @type {import('@docusaurus/types').Config} */
const config = {
  presets: [
    [
      'classic',
      {
        docs: {sidebarPath: './sidebars.js'},
        // blog: false, pages: false 按需配置
      },
    ],
  ],
  // 相对路径字符串即可，路径与第 1 步的复制位置一致
  plugins: ['./plugins/docusaurus-plugin-file-tree'],
};
module.exports = config;
```

> **写法说明**：Docusaurus 内部用 `createRequire(docusaurus.config.js 路径).resolve(插件字符串)` 解析——`./` 相对路径的基准就是**配置文件所在目录**，因此该字符串写法与官方文档常用的 `path.resolve(__dirname, 'plugins/...')` 写法完全等价（二者均已实测通过）。ESM 配置文件（`docusaurus.config.mjs`）中没有 `__dirname`，用字符串写法更简洁。

### 第 3 步：提交并验证

将插件文件夹与配置变更一并提交到仓库，重新构建站点，确认文档中的 `<FileTree>` 正常渲染即可。

> **顺序要求**：本插件必须排在 `@docusaurus/theme-classic` **之后**加载。
> - 使用 `preset-classic` + `plugins: [...]`（最常见）：天然满足；
> - 如果你在 `themes` 数组里显式写了 `'@docusaurus/theme-classic'`，请把本插件也放到 `themes` 中且排在其后。
>
> 顺序错误时构建会给出明确报错（或 dev 控制台输出 `[docusaurus-plugin-file-tree] ...` 警告）。

### 可移植性说明（换机器 / CI 部署）

- 插件只是一组源码文件、**零运行时依赖**，任何机器上都不需要对插件执行 `npm install`；
- 站点的 `package.json` / `package-lock.json` 中**不会出现任何本机路径**，`git clone` 后即可直接构建；
- GitHub Actions 等 CI 无需任何插件相关配置，使用站点标准流程（`npm ci` → 构建）即可。

## 卸载

与手动安装对应，只需删除文件、修改配置，同样不涉及命令行操作：

1. 删除站点仓库中的插件文件夹（如 `plugins/docusaurus-plugin-file-tree/`）；
2. 从 `docusaurus.config.js` 的 `plugins` 数组中移除 `'./plugins/docusaurus-plugin-file-tree'` 条目；
3. 删除所有文档中的 `<FileTree>...</FileTree>` 用法——组件已不存在，残留会导致构建报 `Expected component 'FileTree' to be defined`；
4. （可选）若曾在 `.gitignore` 中添加过插件目录下 `node_modules/` 的规则，可一并移除；
5. 重新构建站点确认。

## 用法

```mdx
<FileTree>
- src/
  - components/
    - FileTree.js 主组件
    - styles.css
  - index.js
- package.json
- **important.ts** 高亮文件
- ...
- empty-dir/
</FileTree>
```

### 语法规则

| 写法 | 含义 |
| --- | --- |
| `- src/` 或含嵌套子列表的条目 | **目录**（带文件夹图标，可折叠） |
| `- README.md 说明文字` | 文件名后的文本渲染为**灰色注释** |
| `- **file.ts** 注释` | 行首 `**加粗**` 的文件为**高亮**样式 |
| `- ...` 或 `- …` | **占位条目**（灰色省略号，无图标） |
| 空目录 | 自动渲染折叠状态的占位子项 |
| 文件名/扩展名 | 自动匹配 seti 图标（`.ts`、`.json`、`Dockerfile`、`README.md`…） |
| 行内代码 / 链接 | `` - `config.ts` ``、`- [链接](url)` 均支持 |

### 组件 Props

| Prop | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `directoryLabel` | `string` | `'directory'` | 目录的屏幕阅读器（sr-only）标签，可用于本地化 |

```mdx
<FileTree directoryLabel="目录">
- src/
  - index.js
</FileTree>
```

### 复制按钮

- 悬浮文件树时，右上角显示复制按钮（定位、边框、透明度、图标动画均与 Docusaurus 代码块的复制按钮一致：默认隐藏 → 悬浮半透明 → 点击后绿色对勾 2 秒）；
- 点击后复制为**纯文本 ASCII 目录树**，可直接粘贴到任意文本编辑器：

```text
<站点仓库>/
├── plugins/
│   └── docusaurus-plugin-file-tree/
│       ├── package.json 注释文字
│       ├── README.md
│       └── src/
├── docusaurus.config.js
└── package.json
```

- 复制规则：`**高亮**`、`` `行内代码` ``、链接等**样式一律剥离**，只保留文字；行内注释（文件名后的灰色文字）以单个空格接在文件名后保留；图标、屏幕阅读器标签不输出；空目录不输出合成的 `…` 占位行。
- 通过 `navigator.clipboard` 复制，非安全上下文自动降级为 `textarea + execCommand`。

## 工作原理

1. 插件通过 `getThemePath()` 提供 `src/theme/MDXContent`：包装 theme-classic 的 MDXContent，在**外层嵌套一个只含 `{FileTree}` 的 `MDXProvider`**——`@mdx-js/react` 的 Provider 会将组件与外层上下文**合并**（`{...外层, ...本层}`），因此 `FileTree` 与任何其他插件注册的组件同时生效、与加载顺序无关；
2. `<FileTree>` 在运行时把 MDX 子节点（React 元素树）转换为 hast，**原样移植** Starlight 的 `processFileTree` 处理器完成结构化（目录折叠、图标、注释、高亮）；
3. 处理结果再转换回 React 元素渲染。通过**实际生效的** `@theme/MDXComponents` 组件表做**恒等映射**，把 theme-classic 的 `MDXUl`/`MDXLi`/`MDXCode`/`MDXA` 等包装组件还原为原生标签参与处理（子节点正是由这张表创建，引用必然一致）；无法识别的组件保持原样渲染。

> **为什么不占用 `MDXComponents`**：`MDXComponents` 是全局组件表，多个插件同时提供它时会**互相整体遮蔽**（后加载者丢弃前者的全部组件，Docusaurus 官方文档明确此限制）。本插件改走 `MDXProvider` 嵌套合并，与提供 `MDXComponents` 的插件（如测验插件、组件包）可任意顺序共存。

## 限制与故障排查

- **必须安装 theme-classic**：否则 webpack 无法解析 `@theme-init/MDXContent`、`@theme/MDXComponents`（构建报 `Can't resolve`）。
- **`FileTree is not defined` 构建失败**：插件加载顺序问题，见上文"顺序要求"。
- **`.md` 文件中不生效**：默认 `markdown.format: 'mdx'` 时 `.md` 也支持 JSX；若你配置了 `markdown.format: 'detect'` 或 `'md'`，请把内容放在 `.mdx` 文件中（或改回 `'mdx'`）。
- **swizzle 过 `MDXComponents`**：不影响本插件（本插件不占用该组件表）；你的 swizzle 文件正常展开原始组件即可：
  ```js
  import Original from '@theme-original/MDXComponents';
  export default {...Original, /* 你的覆盖 */};
  ```
- **swizzle 过 `MDXContent` 或另一个插件也包装 `MDXContent` 且加载在本插件之后**：会遮蔽本插件的包装层，dev 控制台会输出 `[docusaurus-plugin-file-tree] ...` 警告。swizzle 时请展开 `@theme-original/MDXContent`。
- **与其他插件的关系**：本插件只提供 `theme/MDXContent` 一个主题组件，不占用 `MDXComponents`、不修改 webpack 规则、不添加全局 CSS 类（样式全部限定在 `.file-tree` 内），已与 quiz-plugin 等提供全局组件的插件实测同页共存。

## 与原版（Starlight）的差异

- 移除 Astro 专属部分：`Astro.slots.render`、`Astro.locals.t()` 国际化（改为 `directoryLabel` prop）、`data-pagefind-ignore` 等属性；
- 样式从 Starlight 设计令牌（`--sl-*`）映射到 Infima（`--ifm-*`），并增加 `.file-tree` 圆角外框；
- 校验错误由 `AstroError` 改为普通 `Error`（构建期抛出，信息一致）；
- 处理管线由「HTML 字符串 → hast」改为「React 子节点 → hast」，因此不再需要 HTML 解析器。

## 项目结构

```text
docusaurus-plugin-file-tree/
├── package.json                    # 包定义：入口 src/index.js；peerDependencies: react ^18 || ^19；零运行时依赖
├── package-lock.json               # 依赖锁定（仅 devDependencies: react，供单元测试使用）
├── README.md                       # 使用文档（本文件）
├── ai.md                           # 开发日志：移植过程中所有问题与解决方案
│
├── scripts/
│   └── generate-icons.mjs          # 一次性生成脚本：从 Starlight dist 提取 definitions + 152 个 seti 图标
│                                   #   → 输出 src/lib/icons-data.js（npm run generate-icons）
│
├── src/
│   ├── index.js                    # 插件入口（CJS，仅 Node 加载，不参与打包）：
│   │                               #   name / getThemePath() / getClientModules()
│   ├── check-registration.js       # 客户端启动自检：若 theme/MDXContent 包装层被遮蔽则输出明确报错
│   │
│   ├── theme/                      # 主题层（经 getThemePath() 注册为 webpack 主题别名）
│   │   └── MDXContent/
│   │       └── index.js            #   包装 theme-classic 的 MDXContent，外层嵌套
│   │                               #   <MDXProvider components={{FileTree}}>（与外层上下文合并，
│   │                               #   不占用 MDXComponents，不与其他插件冲突）
│   │
│   ├── components/                 # 组件层（ESM，被打包进客户端）
│   │   ├── FileTree.js             #   <FileTree> React 组件：子节点 → hast → 处理 → React 渲染
│   │   └── styles.css              #   样式（Starlight 原版移植，--sl-* → Infima --ifm-*，适配明暗主题）
│   │
│   └── lib/                        # 核心库（ESM；src/lib/package.json 声明 type:module 供 Node 测试解析）
│       ├── package.json            #   {"type": "module"}
│       ├── processor.js            #   Starlight processFileTree 的逐行移植：目录折叠/图标/注释/高亮/占位符
│       ├── react-to-hast.js        #   React 子节点 → hast；含恒等映射（theme-classic 包装组件 → 原生标签）
│       ├── hast-to-react.js        #   hast → React 元素（class↔className 等属性转换）
│       ├── hast.js                 #   零依赖的 hast 工具：h() / visit() / toString()（替代 hastscript 等）
│       ├── type-map.js             #   从主题组件表构建 反向查找 Map<组件引用, 标签名>
│       ├── to-ascii.js             #   处理后的树 → 纯文本 ASCII 目录树（复制按钮的文本来源）
│       └── icons-data.js           #   生成文件（约 328 KB）：图标匹配表 definitions + SVG 图标数据 icons
│
└── test/
    └── processor.test.mjs          # 单元测试（node:test，12 例）：处理器、类型映射、校验错误、React 往返、ASCII 生成
```

> **模块格式约定**（重要，源于移植时踩过的坑，详见 `ai.md`）：
> - `src/index.js` 是唯一 **CJS** 文件——只在 Node 侧被 `require`，从不打包；
> - `src` 下其余文件全部为**纯 ESM**——它们会被 Docusaurus 的 babel 转译，CJS 的 `module.exports` 与 babel 注入的 ESM helper import 冲突会导致客户端水合失败；
> - `node_modules/` 为安装生成的产物，未列入上述结构树。

## 开发

面向插件本身的开发（与站点内的手动安装无关）：

```bash
npm install
npm test                 # node --test 单元测试（处理器移植正确性）
npm run generate-icons   # 从 Starlight dist 重新生成图标数据（scripts/generate-icons.mjs）
```

## 致谢与许可

- 处理器逻辑、图标定义与样式移植自 [Astro Starlight](https://github.com/withastro/starlight)（MIT License © Astro Starlight contributors）；
- 图标基于 [seti-ui](https://github.com/jesseweed/seti-ui) / [seti-icons](https://github.com/elviswolcott/seti-icons)（MIT License © Jesse Weed 等）；
- 本插件以 MIT License 发布。
