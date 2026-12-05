<div align="center">

<img src="assets/preset-manager-icon.png" alt="MieMie Preset Manager Icon" width="88" height="88" />

# MieMie Preset Manager · 咩咩预设管理

**更顺手的 SillyTavern 原生预设与提示词管理前端**

[![Release](https://img.shields.io/badge/Release-v1.2.2-6f42c1?style=flat-square&logo=github)](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.2)
[![SillyTavern](https://img.shields.io/badge/SillyTavern-1.14%20--%201.19-2ea44f?style=flat-square)](docs/COMPATIBILITY.md)
[![MieMie Hub](https://img.shields.io/badge/MieMie%20Hub-API%20v2-0969da?style=flat-square)](docs/HUB-API2.md)
[![Package](https://img.shields.io/badge/Package-v1-54aeff?style=flat-square)](docs/HUB-API2.md)
[![License](https://img.shields.io/badge/License-GPL--3.0--or--later-blue?style=flat-square)](LICENSE)
[![Brand Policy](https://img.shields.io/badge/Brand%20Policy-v2.0-8250df?style=flat-square)](BRAND.md)
[![更新公告](https://img.shields.io/badge/%E6%9B%B4%E6%96%B0%E5%85%AC%E5%91%8A-NOTICE.md-orange?style=flat-square)](NOTICE.md)

[最快安装](#最快安装) · [项目特点](#项目特点) · [源码与构建](#源码与构建) · [文档索引](#文档索引) · [开源协议与品牌说明](#开源协议与品牌说明) · [更新公告](NOTICE.md)

</div>

> **📢 最新公告（v1.2.2）**：修复开启「标签隔离」后影响正文美化的问题，默认隔离名单精简至 15 项，略微压暗面板底色。完整版本日志与升级注意事项请看 **[更新公告（NOTICE.md）](NOTICE.md)**。

咩咩预设管理直接对接 SillyTavern 原生的 Chat Completion 预设与 Prompt Manager——**不发明私有格式、不破坏原始预设文件**，让你在电脑和手机上都能顺滑地切预设、改条目、管参数、玩转预设工具。同一份脚本同时支持独立悬浮运行和接入 MieMie Hub。

---

## 最快安装

### 方式一：通过 MieMie Hub 一键安装（推荐）

如果你的酒馆已经装了 **MieMie Hub `0.9.0+`**，直接在 Hub 扩展中心搜索或识别本仓库 `SheepSheepLab/MieMie-Preset-Manager`，点一下就能安装，后续有新版也能直接原地更新。

- 接入 Hub 后，独立悬浮球会自动收起，统一从 Hub 打开「咩咩预设管理」，也可以按需开启原生快捷入口（详见 [Hub API2 接入说明](docs/HUB-API2.md)）。

### 方式二：手动导入酒馆助手（Tavern Helper）

1. **先做备份**：导入前建议先导出一份常用预设作为备份。
2. **下载正式安装包**：点击下载当前版本 [`MieMie-Preset-Manager-Extension-1.2.2.json`](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/download/v1.2.2/MieMie-Preset-Manager-Extension-1.2.2.json)（[查看 Release v1.2.2](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.2)）。
3. **导入并启用**：打开 SillyTavern → **Tavern Helper（酒馆助手）全局脚本** → 导入该 JSON 并启用。**注意只启用一个预设管理实例**。

### 上手小贴士与运行前提

- **浮球与潜航模式**：独立运行时，屏幕边缘会出现一个可拖动贴边的 64px 悬浮球（自动记忆停靠位置）。你可以在面板内调整浮球大小并开启**潜航模式**——潜航后往屏幕内侧轻拉即可打开面板，原地长按约 `0.9` 秒可拖动位置；面板打开时位于浮球上方，手机窄屏会自动模糊背景并防止误触下层。
- **环境要求**：适配原版 SillyTavern `1.14` 至 `1.19` + Tavern Helper（酒馆助手）。无需安装 Node.js，不从外部 CDN 加载业务代码；启动时自动检测宿主能力，不兼容时会在写入前安全停止。
- **历史版本与旧版升级**：如需旧版 API1 稳定版 `0.7.0`（[Release v0.7.0](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v0.7.0) · [仓库交付文件](delivery/MieMie-Preset-Manager-Extension-0.7.0.json)）或从 `0.2.0` / `0.5.1` 升级，请先阅读 [升级与迁移注意事项](NOTICE.md#️-升级与迁移注意事项)。

---

## 项目特点

> **核心亮点一览**：原生无损保存 · 统一草稿提交 · Emoji 自动分组与批量迁移 · 一聊一预设自动切换 · 按预设独立的工具箱与状态引擎 · PC / 手机双端顺手操作。

### 1. 原生无损 & 统一保存，改预设更安心

- **原样保留预设文件**：直接读写 SillyTavern 原生预设，只修改你动过的字段，写入后还会从磁盘回读核对；所有未知字段、模型配置和分组顺序都完整保留。
- **草稿暂存，一键统一保存**：改提示词、拖顺序、开关条目、复制或删除都不会立刻写盘，等你全部调完，点一下分类右侧的**软盘图标（「保存修改」）**再统一同步到酒馆。关闭面板、切换预设或重新读取前都有未保存提醒，不怕误操作丢改动。
- **清晰防误删机制**：条目支持复制、解锁移出发送顺序（保留定义，随时可重新挂接）和永久删除，并保守保护 Marker 与系统内建条目。

<details>
<summary>查看原生字段与操作语义细节</summary>

- 高级设置默认折叠，支持编辑原生 Role、Trigger、Position、Depth、Order 与 `forbid_overrides` 等字段；Marker 内容由酒馆自动生成，不作为普通文本编辑。
- **Copy** 仅用于普通自定义条目；**Delete** 保守保护 Marker 及内建保留项；**Detach（解锁）** 按原生资格 `system_prompt === false` 仅移出当前发送顺序并保留定义与其他分组。完整边界见 [Compatibility Notes](docs/COMPATIBILITY.md)。

</details>

### 2. 顺手的预设管理、Emoji 自动分组与跨预设迁移

- **预设一站式管理**：内置随选中项定位的页面内下拉菜单（不弹难用的系统原生选择器），支持导入（同名自动去重）、完整导出、完整复制、基于酒馆原始 Default 模板新建、重命名与删除。
- **Emoji 前缀自动分组**：只要条目标题以 Emoji 开头（例如 `🧷卡原生思维链-规则`、`📕文风:FateZero`、`【📕文风】正文`），哪怕只有单个条目也能自动归类。支持电脑整卡拖拽、手机长按约 `350ms` 拖动、以及键盘 `Alt+↑/↓` 排序，分类内拖动不会打乱其他分类的位置。
- **跨预设批量迁移**：在「更多预设操作 → 预设条目迁移」里以只读方式浏览来源预设，支持单选/多选搬运条目；无同名项一次选定插入位置（顶部/底部/分类末尾），同名项逐条对比并自由选择「仅覆盖提示词」或「覆盖全部受支持属性」，确认后进入主界面统一保存。

### 3. 一个对话记住一个预设 & 参数面板

- **每聊天独立绑定**：每个单人或群聊窗口首次进入时会自动记住当时的默认预设，之后修改全局默认只会影响新开对话；与酒馆原生预设选择器双向同步，改名、刷新、重启都不会丢绑定，且在预设尚未安全应用或有未保存改动时自动保护生成流程（详见 [Per-Chat Binding](docs/PER-CHAT-PRESET-BINDING.md)）。
- **常用参数随手调**：列表顶部的「预设参数设置」可快速调整上下文/回复长度、备选回复数、温度、频率/存在惩罚、Top P、流式输出、请求思维链与推理强度，并同样走统一保存流程。

### 4. 按预设独立的「预设工具」与三大对话状态引擎

「预设工具」与「预设参数设置」并排显示，**每个预设单独保存自己的开关与自定义提示词**：

| 工具 / 引擎 | 能帮你做什么 |
| --- | --- |
| **标签隔离** | 避免思维链等正文以外的游离标签被正则误匹配，默认内置 15 项精简名单，支持按预设自定义添加。普通预设默认仅开启此项。 |
| **低思考模式** | 在当前模型支持时自动选用已确认的最低推理档位，并关闭原生思维链回传。 |
| **工具调用回复** | 在支持工具调用的 OpenAI / Custom（OpenAI 兼容）/ OpenRouter / Google AI Studio / Vertex AI 连接上，通过工具完整接收整条回复后再还原显示。 |
| **好感度引擎** | 自动识别预设中的方括号区块与分隔线，按规则结算本回合变动并写回完整名单；复制到新对话开场白即可继承，重生成与续写自动衔接状态。 |
| **状态栏引擎** | 首次生成完整状态栏，后续按条目标题增量合并变化，增量提示词可自由编辑。 |
| **世界运行报告引擎** | 首次生成完整报告，后续按 `【模块标题】` 增量合并变化，增量提示词同样可编辑。 |
| **拼音 / Unicode 转义** | 本机将最新用户消息转为无声调拼音（聊天记录保留原文），或对上下文做 Unicode 转义并可选「编码回复」自动解码还原（两者互斥）。 |
| **官方预设下载** | 在「更多预设操作 → 预设下载」浏览官方预设、配套正则、发布日期与更新日志，支持一键下载并绑定正则，导入前自动校验文件大小与 SHA-256。 |

> 带有「📜说明」和 SheepSheep 署名的咩咩预设默认启用「低思考模式」「工具调用回复」与三大对话状态引擎；若未填写最大回复长度，默认使用 `64000`（已有设置优先）。

### 5. 多端体验与数据隐私提醒

- **PC & 手机双端打磨**：采用自适应浮窗布局（无主窗口全屏黑罩），针对手机窄屏、横屏安全区和软键盘弹出做过专门适配，主要按钮触控区均不小于 `44px`，切屏或旋转时保留当前编辑草稿。
- **本地处理与导出提醒**：所有分组与编辑均在浏览器本地完成，仅通过当前酒馆宿主接口读写。**注意：导出功能会保留完整原始预设设置**（可能包含 `proxy_password`、`custom_include_headers` 或接口地址，不会自动脱敏），请妥善保管并在分享前自行检查。

---

## 源码与构建

### 环境要求

- **Node.js** `>= 22`
- **npm**（依赖版本由 `package-lock.json` 严格锁定）

### 常用构建与测试命令

在仓库根目录执行：

```sh
# 1. 安装锁定依赖
npm ci

# 2. 严格 TypeScript 检查、Node 回归测试、打包交付产物与语法检查
npm run build

# 3. 校验 MieMie GitHub Extension Package v1 契约与安装/更新测试
npm run test:package-v1

# 4. 运行 Playwright 浏览器与移动端响应式测试（默认启动本机 Chrome）
npm run test:browser
```

其他常用命令：

- `npm test`：仅转译并运行 Node 单元测试。
- `npm run check`：仅执行生产源码 TypeScript 类型检查。
- 使用 Playwright 内置 Chromium 运行浏览器测试及完整专项测试命令见 [Testing](docs/TESTING.md)。

### 构建产物与源码结构

构建产物输出在 `delivery/`，遵循 **MieMie GitHub Extension Package v1** 规范，自动生成并校验 `manifest.json`、ASCII 文件名 Extension JSON、`MieMie-Extension-update.json` 与 `SHA256SUMS`。其中 `manifest.json` 是发布与运行时展示信息的唯一来源（Product ID：`miemie.preset-manager`，Hub API：`2`）；构建生成的 `preview.html` / `preview.js` 仅用于本地人工数据演示，不作为真实酒馆运行依据。

<details>
<summary>📁 展开查看核心源码目录与模块职责</summary>

| 文件 / 目录 | 职责 |
| --- | --- |
| `contracts.ts` / `model.ts` | 原生数据结构类型、校验、自动分类与局部 Prompt 操作 |
| `st-adapter.ts` | SillyTavern 宿主能力检查、版本适配、磁盘回读与并发保护 |
| `controller.ts` | 草稿状态、互斥操作与内存备份 |
| `ui.ts` / `styles.ts` / `icons.ts` | PC / 手机共用界面交互、样式与 SVG 图标 |
| `dual-mode.ts` | 单业务实例的 MieMie Hub / 独立悬浮入口生命周期管理 |
| `index.ts` | Tavern Helper 脚本启动与停用入口 |
| `preview.ts` | 本地演示入口（不打包进交付脚本） |
| `build.cjs` / `tests/` | 构建打包脚本、数据与宿主契约测试、Playwright 浏览器测试 |

</details>

---

## 文档索引

| 分类 | 文档 | 说明 |
| --- | --- | --- |
| **更新与公告** | [NOTICE.md](NOTICE.md) | 版本更新公告、完整变更历史与旧版升级迁移指南 |
| **规划与协作** | [PRODUCT_PLAN.md](docs/PRODUCT_PLAN.md) · [CONTRIBUTING.md](CONTRIBUTING.md) | 产品需求规划与社区协作规范 |
| **架构与能力** | [HUB-API2.md](docs/HUB-API2.md) · [PER-CHAT-PRESET-BINDING.md](docs/PER-CHAT-PRESET-BINDING.md) | Hub Runtime API2 接入规范、每聊天独立绑定规则 |
| **呈现与交互** | [APPLICATION-PRESENTATION.md](docs/APPLICATION-PRESENTATION.md) · [PRESENTATION-REVIEW.md](docs/PRESENTATION-REVIEW.md) | Native / Floating 窗口呈现、入口分工与评审记录 |
| **兼容与问题** | [COMPATIBILITY.md](docs/COMPATIBILITY.md) · [KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md) | 宿主版本适配边界、原生语义限制与已知问题 |
| **测试与验收** | [TESTING.md](docs/TESTING.md) · [REAL_HOST_VALIDATION.md](docs/REAL_HOST_VALIDATION.md) | 自动化测试清单、18 项真实宿主验收标准与实机证据 |
| **协议与治理** | [LICENSE](LICENSE) · [BRAND.md](BRAND.md) · [ASSETS-LICENSE.md](ASSETS-LICENSE.md) · [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | 开源协议、品牌政策、保留素材授权与第三方声明 |

---

## 开源协议与品牌说明

### 软件代码许可

本项目软件代码采用 **[GNU General Public License v3.0 or later](LICENSE)**（SPDX：`GPL-3.0-or-later`）。[LICENSE](LICENSE) 保留完整未修改的 GNU GPL v3 正文，本说明明确启用「或任何后续版本」选项。遵守 GPL 即可自由使用、修改、Fork、再分发、商业使用代码，并对自己的 GPL Fork 收费；软件不提供任何担保。

*Software code is licensed under GNU GPL version 3 or, at your option, any later version, without warranty. Contributor authorship and copyright notices remain intact.*

### 归属、品牌与保留素材边界

- **官方身份与贡献归属**：**SheepSheep** 为 Founder / Project Initiator，**SheepSheepLab** 为官方 GitHub 开发、维护与发布命名空间。所有社区贡献者保留其真实署名、版权与提交记录（包括 **louisSSR** 的历史贡献与版权），品牌政策不改变贡献归属。
- **品牌与保留素材（MieMie Brand Policy v2.0，2026-09-24 生效）**：「咩咩」与「MieMie」为地位同级的中英文官方品牌，品牌名称、Logo、角色形象及指定视觉资产不因代码采用 GPL 而自动开放。当前唯一 Reserved Asset 为 `assets/preset-manager-icon.png`（不排除整个 `assets/` 目录），其以 Base64 内嵌于产物中亦不代表自动授予 GPL 素材许可。
- **Fork 与转载规则**：第三方独立 Fork 请使用自有名称、Logo、Icon 与主要视觉身份，并在未获单独授权时移除或替换上述保留 PNG；允许在 About / README / Credits 中如实标注 `"Based on MieMie Preset Manager"` 或 `"Compatible with MieMie Preset Manager"`（免费或收费产品均可，但不得暗示官方背书）。免费原样转载含保留素材的官方包须保留声明并标明官方来源与转载者身份；默认素材许可不授权收费转售该含图包。以上品牌与素材边界不对 GPL 代码附加限制。

相关完整文件：

- [LICENSE](LICENSE) — GNU GPL v3.0 or later 完整正文
- [BRAND.md](BRAND.md) — 品牌身份与正常引用规则（MieMie Brand Policy v2.0）
- [ASSETS-LICENSE.md](ASSETS-LICENSE.md) — 指定保留素材（`assets/preset-manager-icon.png`）来源与使用范围
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — 第三方依赖与声明
- [tests/fixtures/README.md](tests/fixtures/README.md) — 测试夹具来源与上游许可
