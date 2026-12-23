# 第三方声明

MieMie Preset Manager 的项目代码按 [GPL-3.0-or-later](LICENSE) 提供，贡献者身份由 Git 提交和 PR 记录保留。下列第三方内容保留各自的来源与许可，不将它们重新标注为本项目原创或 GPL。

## SillyTavern 测试资料

以下文件包含 [SillyTavern](https://github.com/SillyTavern/SillyTavern) 的公开资料，归 SillyTavern 的相应作者与贡献者所有，保留上游 **AGPL-3.0** 许可；完整许可见 [tests/fixtures/SillyTavern-LICENSE.txt](tests/fixtures/SillyTavern-LICENSE.txt)。

| 文件 | 内容与来源 |
| --- | --- |
| `tests/fixtures/st-1.18.0-default.json` | 未修改的官方 Default 预设，取自 1.18.0，commit `51ad27fb86d39a3daca3adaa970375c9670c12df`。 |
| `tests/fixtures/st-1.19.0-default.json` | 未修改的官方 Default 预设，取自 commit `06bde939fb1e9c4c8d8641d810f0a916b5bce127`，已与 1.19.0 的 commit `7e8663cd9c184a550b37238218bdd32c6efc68e9` 核对为一致。 |
| `tests/fixtures/st-binding-contracts.json` | 固定官方 1.18.0 / 1.19.0 的 22 个未修改原生函数/方法：生成、事件、metadata 保存、auto-select 和目录；保留完整来源文件 hash 与原行号。仅测试使用，AGPL-3.0 不变。 |
| `tests/fixtures/st-chat-rename-contracts.json` | 固定 ST 1.18.0 / 1.19.0 未修改的原生聊天重命名函数，保留来源文件 hash、行号和片段 hash；仅测试，AGPL-3.0 不变。 |
| `tests/fixtures/st-native-contracts.json` | 上述固定版本的 46 段未修改 JavaScript 源码摘录，逐段记录 commit、文件位置、行号及完整来源文件的 SHA-256。 |

逐项来源见 [测试资料说明](tests/fixtures/README.md) 和 [源码溯源记录](docs/source-provenance.json)。这些资料仅供本地测试，未导入生产入口，也不进入生产 bundle 或 Extension JSON。测试夹具保留其 AGPL 许可，不因与项目代码放在同一仓库而改标为 GPL。

两个 Default 文件是公开的官方测试基线，不包含用户的私人预设；其中名为 `nsfw` 和 `jailbreak` 的 Prompt 正文为空。其他测试数据由本项目构造。源码摘录测试使用模拟的 DOM、事件和存储依赖，不代表已经通过真实 SillyTavern 宿主验证。

## MieMie Hub 测试源码

`tests/fixtures/hub-v1-contracts.json` 包含 SheepSheepLab/MieMie-Hub commit `36aaec46282e67bd01b87035165977a40d23acc9` 的 9 段未修改源码摘录（Runtime、provide、面板、Launcher 渲染和 Surface）。相应作者与贡献者的版权和上游 GNU GPL v3 许可保留，完整上游许可见 [tests/fixtures/MieMie-Hub-LICENSE.txt](tests/fixtures/MieMie-Hub-LICENSE.txt)。逐段记录文件、行号和完整来源文件 SHA-256；仅在本地测试中执行，不进入生产 bundle 或 Extension JSON，也不代表真实 Hub 实机验收。

## 运行时依赖

[pinyin-pro](https://github.com/zh-lx/pinyin-pro) 3.29.5 由 zh-lx 及其贡献者维护，按 MIT 许可随生产脚本打包，用于在本机将用户消息中的汉字转为拼音。[licenses/pinyin-pro-MIT.txt](licenses/pinyin-pro-MIT.txt) 保留 npm 包的完整版权和许可文本，构建产物同时附带该文本。

## 构建与测试工具

开发依赖由 `package.json` 和 `package-lock.json` 记录。下表列出直接依赖；完整依赖树及各包附带的许可随包管理器安装，可在锁文件和安装包中核查。

| 工具 | 版本 | 许可 | 用途 |
| --- | --- | --- | --- |
| [TypeScript](https://github.com/microsoft/TypeScript) | 6.0.3 | Apache-2.0 | 类型检查、测试转译。 |
| [webpack](https://github.com/webpack/webpack) | 5.108.4 | MIT | 生成浏览器 bundle。 |
| [ts-loader](https://github.com/TypeStrong/ts-loader) | 9.6.2 | MIT | 构建时编译 TypeScript。 |
| [Playwright](https://github.com/microsoft/playwright) | 1.62.1 | Apache-2.0 | 本地浏览器自动测试。 |

不随仓库提交 `node_modules` 或浏览器二进制。生产代码无需从 CDN 加载这些开发工具。生成的 bundle 包含 webpack 的运行时辅助代码，其版权属于 JS Foundation 和其他贡献者，按 MIT 许可提供；[licenses/webpack-MIT.txt](licenses/webpack-MIT.txt) 是从 webpack 5.108.4 安装包精确复制的完整许可，构建产物同时保留此许可文本。

## 接口参考与界面图形

SillyTavern 和 [Tavern Helper / JS-Slash-Runner](https://github.com/N0VI028/JS-Slash-Runner) 是宿主及接口参考来源，具体核对版本见 [兼容说明](docs/COMPATIBILITY.md)，SillyTavern 文件哈希见 [源码溯源记录](docs/source-provenance.json)。除上文列明的 SillyTavern 测试资料外，本项目没有随生产包分发这两个宿主的实现。

当前分支 Hub 集成只使用公开 API2 生命周期、面板挂载、可选 Native Window 与 Back；下方固定 API1／Shortcut 测试来源仍是历史证据，不进入生产包。早期独立版本的业务与 2.0.0 集成所用源码见下文来源说明。

`icons.ts` 中的内联 SVG 控件是本项目编写的几何界面图形，随软件代码使用 GPL-3.0-or-later；没有引入第三方图标库或字体，也不将这些 SVG 控件声称为官方角色资产。正式产品 PNG 由维护者提供，其单独素材记录见 ASSETS-LICENSE.md。品牌身份与指定素材的边界仍见 [BRAND.md](BRAND.md) 和 [ASSETS-LICENSE.md](ASSETS-LICENSE.md)。对宿主或其他项目的提及不表示获得其官方背书。

## Native Application Presentation 来源

`native-launcher.ts`、`native-floating-presentation.ts` 与 `presentation-styles.ts` 的原生入口、Dock、窗口动画和 Header Hero 结构 Adapted from [MieMie Polisher 1.2.1](https://github.com/SheepSheepLab/MieMie-Polisher/tree/5a0a5cf9f4ac7cf5dbb9dac0134d307ad1caa9d1)，commit `5a0a5cf9f4ac7cf5dbb9dac0134d307ad1caa9d1`，按 GPL-3.0-or-later 保留上游贡献归属，并改为 Preset Manager 的 TypeScript、产品身份、Dock key 和紫色 Accent。

`official-presentation.ts` 的悬浮入口避让思路参考 [MieMie Story Director](https://github.com/SheepSheepLab/MieMie-Story-Director/tree/90e23f85803b6b07d91bcda2a08ed94c6474ec9b)，commit `90e23f85803b6b07d91bcda2a08ed94c6474ec9b`，GPL-3.0-or-later。该项目的 Native Presentation 同样据实注明 Adapted from Polisher；本次只沿用展示分层与官方应用结构，不复制其业务 Core 或品牌资产。许可文本见本项目 [LICENSE](LICENSE)；固定源文件哈希见 [source-provenance.json](docs/source-provenance.json)。

`tests/fixtures/hub-v1-shortcut-launchers.js` 为上述固定 Hub commit 的原始 `src/shortcut-launchers.js`，Git blob `93436eefe54d4d89be94f40109f3f9dba072d43e`，相应作者与贡献者及 GNU GPL v3 许可保持上游归属。此夹具仅用于离线浏览器测试，未进入生产 bundle。

## 2.0.0 集成故事导演与润色工具

生产源码的 `workflow-legacy/director.cjs` 和 `workflow-legacy/director-defaults.cjs` 基于 [MieMie Story Director 1.1.0](https://github.com/SheepSheepLab/MieMie-Story-Director/tree/5245b7823315fab88847a683fd792ae5a94359d9) 的 `src/core.js` 与 `src/default-prompts.js`，分别用于预设规划、报告校验、主请求交接和默认库迁移。`workflow-legacy/polisher.cjs` 取自 [MieMie Polisher 1.6.0](https://github.com/SheepSheepLab/MieMie-Polisher/tree/ed71c46952821b52dae68a5bac830d6f75aa009a) 的 `legacy-tool.js` 纯业务函数，用于正文区段、术语、接口兼容、保护标签、原文发送与润色／翻译默认条目。集成后的代码保留原项目和相应贡献者的版权归属，并依照 GPL-3.0-or-later 分发。

`workflow-legacy/panels/` 的界面来自上述两个固定版本。故事导演沿用 `src/host/business-runtime.generated.js` 的面板及交互、`src/ui/official-presentation.js`、`src/ui/default-prompt-protection.js` 和 `assets/official-ui.css`。润色工具沿用 `legacy-tool.js` 的面板及交互、`prompt-library.js` 和 `assets/theme.css`。两者还沿用各自的生命周期辅助代码，并共用预设管理的标题栏与返回栏。移植的界面通过预设管理读取设置与请求状态，保留原有代码与贡献归属，以 GPL-3.0-or-later 分发。


## Hub Package v1 test fixture

`tests/fixtures/hub-package-v1/` retains byte-exact Package source modules and `tests/package-manager.test.mjs` from [MieMie Hub](https://github.com/SheepSheepLab/MieMie-Hub/tree/36aaec46282e67bd01b87035165977a40d23acc9), commit `36aaec46282e67bd01b87035165977a40d23acc9`. Upstream contributors retain attribution, GPL-3.0-or-later; the unmodified GPL text is included in the fixture LICENSE. Paths and SHA-256 are recorded in provenance.json. Test-only imports; no Hub Package implementation or upstream test data enters the production Extension. Synthetic script trees and development HTTP responses are not real-host evidence.

`tests/fixtures/st-regex-contracts.json` preserves unchanged public ST 1.18.0 / 1.19.0 notification and message-display snippets under AGPL-3.0. Source URLs, immutable commits, full-source SHA-256, and line numbers accompany each snippet; see `tests/fixtures/SillyTavern-LICENSE.txt`. These fixtures remain test-only and are excluded from the production bundle.


> 隐私历史迁移说明：文中涉及的提交标识已对应至迁移后历史；历史测试时间、结论及贡献归属保持原意，不表示重新执行了当时的验收。原始记录由维护者受保护保存。
