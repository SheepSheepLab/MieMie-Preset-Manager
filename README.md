# MieMie Preset Manager · 咩咩预设管理

在 SillyTavern 管理聊天补全预设，编辑提示词条目，让不同聊天记住各自的预设。电脑和手机都可使用，支持独立运行和咩咩 Hub。

**源码版本 `2027.1.0`** · [最新正式版](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/latest) · [项目源码](https://github.com/SheepSheepLab/MieMie-Preset-Manager) · [下载与更新日志](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases) · [兼容说明](docs/COMPATIBILITY.md) · [反馈问题](https://github.com/SheepSheepLab/MieMie-Preset-Manager/issues)

MieMie Preset Manager is a frontend for SillyTavern's native Chat Completion presets and Prompt Manager. It preserves native data and does not introduce a proprietary preset format.

> **修改或覆盖预设前，请备份重要内容。** 主动重新读取前请确认需要保留的编辑已保存。导出文件可能包含连接密钥，请勿公开上传。

## 安装当前版本

1. 在[最新正式版](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/latest)中下载酒馆助手脚本 `MieMie-Preset-Manager-Extension-<版本号>.json`。请核对版本号和附件名称。
2. 打开 Tavern Helper（酒馆助手）的全局脚本，导入 JSON 并启用一个实例。独立运行时点悬浮球打开，无需安装 Hub。
3. 使用兼容的 Hub 时，从蜂窝或右侧栏打开「咩咩预设管理」。要通过 Hub 安装或更新，请核对仓库来源、版本和 Package v1 兼容性。同一脚本只需安装一次。

**旧手动 0.2.0 迁移：** 当前 Hub 不识别缺少 repository 的旧身份行，不能安全自动升级此实例。先导出/备份旧脚本和重要预设，停用旧实例，在 Helper 中确认备份可恢复后手动移除旧脚本，再从 Hub 安装当前版本；不要同时启用两个实例，也不要依赖按名称猜身份。Hub 不会将旧脚本的 data 自动迁移给新实例；需要保留的设置应由用户依据备份核对。Preset Manager 的业务数据模型和预设保存位置没有改变。v0.2.0 Tag、Assets 和 Notes 保持历史原样。旧自定义 component manifest 已从当前构建中退休；它不是标准 Package v1。

**从 0.6.0 升级：保留有效的 binding-v2 聊天绑定。** 全局默认改变不影响已有有效绑定。仅从 0.5.1 及更早旧绑定系统升级时，旧绑定关系不迁移；该历史规则不适用于 0.6.0 → 0.7.0。

## 常用操作

- **编辑条目**。条目窗口的「保存」暂存本次修改，回到主页面再点「保存修改」写入酒馆。手机长按卡片排序，键盘可用 `Alt+↑/↓`。
- **切换预设**。新聊天按默认预设初始化。已绑定的聊天保留自己的选择，之后修改默认预设不影响已有有效绑定。
- **迁移条目**。从「更多预设操作」进入「预设条目迁移」，选择已保存的来源。核对同名项和插入位置后，在主页面统一保存。

- **搜索条目**。点分组栏旁的放大镜展开搜索。删空关键词会恢复列表，搜索框保持展开。点关闭按钮可清空搜索并收起。
- **提示词用量**。查看预设条目、世界书、缓存分析、安全分析和上下文日志。模型或中转没有返回的评分显示为「未返回」。本地统计和接口回报分开显示。

「更多预设操作 → 预设下载」提供官方预设、正则、发布日期和更新日志。可单独导入预设，或同时下载配套正则并绑定到新预设。单独下载正则时可保存原始 JSON 到浏览器下载位置，也可绑定到已有预设。已有规则时，下载的正则按顺序追加到末尾。

浮球可在工具内调整大小并启用潜航模式。潜航后向屏幕内侧拉动可打开，原地长按约 0.9 秒可拖动。面板打开时位于浮球之上，窄屏会模糊背景并挡住下层点击。

## 内置故事导演与润色工具

预设主页在【预设参数设置】和【预设工具】下方提供【故事导演】与【润色工具】。点击工具名称启停，状态随当前预设保存，入口微光表示自动功能已待命。点击右侧编辑按钮打开设置。桌面和手机共用顶部图标标签栏，导演有 3 页，润色有 5 页。可按左右方向键切换，按 Home 或 End 跳到首尾。管理页为紫色，导演设置为冷蓝色，润色设置为柔粉色。提示词内容由各预设共用，导演提示的启用顺序和润色／翻译条目由使用该提示词的预设保存。

两项同时启用时，导演副 API 先规划，酒馆主模型负责生成最终正文，润色副 API 在正文完成后处理。`2.0.0` 开发版曾使用聊天输入区上方的【回复与通知】和【末条回复】。`2027.1.0` 本地候选的查看与操作路径见 [API2 新版候选审核](#api2-新版候选审核)。预设条目迁移在主界面统一保存并回读确认后显示完成通知。

已有故事导演和润色工具的提示词、接口配置、角色偏好及可匹配的原文备份可以在同一酒馆迁移。使用集成版前，请在酒馆助手停用旧独立脚本并刷新，再按预设启用两个功能。导演仍要求兼容的咩咩预设故事模式，两个工具的副 API 可以分别配置。

<details>
<summary>预设选择、保存、排序与移动端操作</summary>

## 日常操作

顶部显示实际当前预设。选择框使用与参数设置一致的页面内下拉菜单，不调用系统选择窗口；展开按当前选中行定位，保持原顺序，边界不足时自动调整高度与滚动。导入和完整复制会先保存，再切换到新预设；同名导入生成唯一名称。更多菜单提供完整导出、复制当前预设、新建、重命名和删除。新建时沿用酒馆可用的模板和默认设置。切换时是否同时应用模板里的 API 配置，由酒馆原生「将预设与 API 配置绑定」开关决定。

打开管理器时复用酒馆已加载的数据。点击「重新读取实际状态」可主动重读已保存的预设。原生界面的临时修改与管理器内的草稿分别处理。

当前版本采用统一保存：Prompt 编辑窗口的“保存”只暂存本次编辑，取消丢弃本次编辑；条目排序、开关、复制、新增、解锁／挂接与删除先留在本地。底部的保存图标（“保存修改”）在无改动时变暗，有改动时可用；点击后统一写入酒馆并核对保存结果。“重新读取实际状态”在有未保存内容时确认放弃，读取成功后恢复实际数据；读取失败保留修改。关闭预设管理时也会提示未保存内容，选“是”丢弃，选“否”继续编辑。导出使用已保存版本，保留未提交的草稿。新增条目和保存操作位于底部。打开「高级设置」可编辑更多属性，支持原生 Role、Trigger、Position、Depth、Order 和 `forbid_overrides` 等字段。未知字段保留；Marker 内容由酒馆生成，不作为普通文本编辑。“解锁”将可操作条目从当前发送顺序移出，保留定义；可重新挂接，或确认后永久删除。Copy 是 MPM 的便利功能，只允许普通自定义条目；物理 Delete 同样保守保护 Marker、内建／保留 identifier。Detach 则按固定原生资格 `system_prompt === false`，允许合法特殊条目仅移出当前顺序；定义、其他组和未知字段保留。三者独立，见 [Compatibility](docs/COMPATIBILITY.md)。

整张卡片的非交互区域都可拖动；手机长按约 350ms 后拖动，正常滑动不提交排序。键盘聚焦卡片后可用 Alt+↑/↓ 排序。自动分组要求分类前缀以 Emoji 开头，例如 `🧷卡原生思维链-规则`、`📕文风:FateZero` 或 `【📕文风】正文`。符合规则的单个条目也会形成分类。分类在浏览器内计算，分类内排序只置换该分类原有位置。

界面包含窄屏、低高度横屏、安全区和 `visualViewport` 布局处理，主要按钮触控区域至少约 44px。尺寸变化保留编辑草稿、焦点和选区；编辑区滚动，保存按钮位于编辑窗口底部。旋转时取消正在进行的拖动。实际 iOS Simulator Mobile Safari 已验证软件键盘、编辑保存/取消、可见区域适配及基础旋转，Owner 另确认长按排序与刷新持久化；普通触摸列表滑动由 Owner 补充确认；拖动期间旋转等未测细项保留原范围，不声称物理手机通过。

在手机上点标题即可改名，点正文即可定位光标。双击英文标识符时，可连续选择字母、数字和下划线。键盘打开时可在正文内滚动，收起键盘后使用底部操作栏。

## 对话绑定与预设参数

0.6.0 采用“一个对话，记住一个预设”：每个单人或群聊文件首次进入时保存当时的默认预设。以后修改默认只影响新聊天，以及绑定预设已确认删除的聊天。选回默认预设仍保存独立绑定。酒馆原生选择与管理器双向同步：有聊天时更新此聊天，无聊天时更新默认；切换聊天中的原生自动选择不会覆盖已有绑定。重命名保留稳定 ID；已确认删除时，将默认正式写成该聊天的新绑定。网络失败不会当成删除。0.5.1 的旧绑定 namespace 保留但忽略，旧聊天首次进入按新规则初始化。

0.6.0 的生成保护曾要求先保存或放弃未保存修改。`2027.1.0` 候选在当前聊天绑定与应用预设都已确认时，沿用已确认的预设发送，管理器草稿仍由用户保存或放弃。预设内容由用户自由编辑，绑定不冻结内容，也不创建隐藏副本。生成前检查当前聊天与预设，原生斜杠命令与工具续接沿用酒馆的生成生命周期。

列表顶部的“预设参数设置”可编辑上下文/回复长度、备选回复数量、温度、频率/存在惩罚、Top P、流式、请求思维链和推理强度。它随列表滚动，不参加 Prompt 排序。推理强度与顶部预设选择共用选中项定位浮层，保持原顺序及高亮，展开不挤动设置内容。推理选项高度和展开位置随选中项及可用空间自适应，不固定显示数量；两个菜单的边缘阴影随可滚动内容出现／消失，预设菜单保留原有高度和展开位置。设置窗口“保存”先暂存，分类右侧软盘再统一写入；取消不写入。仅缺失字段在明确确认时补默认，已有 0、false 和未知枚举保持原值；具体默认和原生限制见 [Compatibility](docs/COMPATIBILITY.md)。

自动对话切换遇到已授权的预设内嵌正则时，尝试用原生消息显示接口更新可见内容，减少重复重载提示。首次授权、手动切换和其他通知不变；无法安全刷新时保留原生提示，不改写聊天内容。`2027.1.0` 候选在保存目录临时回读失败时复用仍有效的确认结果。当聊天、绑定或实际预设不一致时停止生成。保护范围为经原生 Generate 发起的请求。详见 [Binding](docs/PER-CHAT-PRESET-BINDING.md)。

</details>

<details>
<summary>预设工具的默认值、适用接口与对话状态引擎</summary>

「预设工具」与「预设参数设置」并排显示，每个预设独立保存工具设置。「发送消息转拼音」默认关闭。开启后，酒馆聊天补全的常规回复会在发送前将最新一条可识别的用户消息转成无声调拼音。聊天记录保留原文，转换在本机完成。

同一张工具卡也提供「上下文 Unicode 转义」。它逐条编码已组装的聊天补全文本，包括预设和历史消息。拼音和 Unicode 一次启用一种，Unicode 默认回复原文。选用「编码回复」时，收到完整的 JSON 字符串后先解码，再进入酒馆的正则、显示和保存流程。使用流式连接时，编码回复会在收完后一次显示。编码会增加上下文和回复的 token 用量。

「工具调用回复」开启后，在支持工具调用的 OpenAI、Custom（OpenAI 兼容）、OpenRouter、Google AI Studio 或 Vertex AI 连接上，常规生成和重 Roll 会通过一个工具接收整条回复。脚本收齐后还原为普通回复，再交给对话状态工具及酒馆的显示和保存流程。现有预设可以直接使用。原生续写、同时生成多个候选、已有工具或指定结构化输出的请求沿用酒馆流程。普通文本回复可以照常显示，工具结果不完整且没有正文时会提示重试。

「好感度引擎」识别预设里成对的方括号标题与分隔线。AI 提交变化，脚本按预设规则结算并把完整名单写回原有好感度区块。下一轮以当前对话中的最近有效名单为准。把带名单的原始回复复制到新对话开场白即可继承，名单随聊天文件删除。重生成使用该回合之前的名单，续写同一条回复时延续已有状态。启用时会等完整回复到齐再结算。

「状态栏引擎」首次生成完整状态栏，后续按条目标题合并变化。「世界运行报告引擎」同样从完整报告开始，后续按 `【模块标题】` 合并变化。两者的增量提示词都可在预设工具中编辑。

没有同名工具记录时，普通预设的开关默认全部关闭，包括「标签隔离」。若「📜说明」条目含有可识别的 SheepSheep 署名，则默认开启「标签隔离」「好感度引擎」「状态栏引擎」和「世界运行报告引擎」。已有选择优先。旧记录只缺「标签隔离」时，仅补齐该项。玩家可按预设单独调整。

低思考模式使用当前模型已确认的最低推理档位并关闭原生思维链回传。咩咩预设缺少最大回复长度时使用 64000，已设置的值优先。

`2027.1.0` 本地候选从聊天顶部显示当前任务阶段、参考估时或已等待时间，以及适用的重试读数。点击紧凑任务会在 Hub「应用通知」的「咩咩预设管理」分组展开接口状态、路由诊断与当前可用操作。没有 Hub 通知能力时，点击聊天顶部的同一条提示原地展开。开启润色后，可在 Hub 同一分组或独立通知的状态行下方直接使用「发送原文」、按模式翻译或重做末条回复，以及「查看原文」。生成中打开或关闭预设管理窗口，当前通知继续计时。详见 [通知中心接入协议](docs/NOTIFICATION-CENTER-API2.md#202710-通知布局复验)。

</details>

## 数据与隐私

读取完整原生 Preset，修改目标字段后保存，不从简化模型重建 JSON。未知字段、生成／模型配置及所有 `prompt_order` 分组保留。保存和重命名沿用原生接口，正常完成时使用写入回执。遇到回执不明确或需要核对写入结果时，再读取相关状态。跨设备接着编辑前，可主动重新读取已保存的版本。

导出包含**完整原始设置**，可能含 `proxy_password`、`custom_include_headers`、连接地址或其他敏感字段；不会自动脱敏。导出文件和个人备份应作为私人数据保管，分享前另行检查。内存备份在停用脚本、关闭或刷新酒馆页面后清除。原生服务端没有跨请求事务，不能保证跨浏览器并发写入的绝对原子性。

分类和编辑在浏览器本地处理，通过当前 ST 宿主的原生接口读写。「预设下载」请求公开目录、更新日志与附件。下载请求只包含公开条目标识。启用 Hub 通知能力时，当前任务进度也会显示在通知中心。宿主发送的模型请求由酒馆及其连接设置决定。

## 项目状态 / Status

- 原版 SillyTavern 适配范围为 1.14–1.19。各系列与酒馆助手 4.11.3 的验证见 [1.1.0 发行说明](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.1.0)。各版本实测环境不同，参见 [1.2.2 验证记录](docs/RELEASE-1.2.2.md)。
- Hub 0.9.0 起提供 Extension API2。预设管理 [v0.8.0](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v0.8.0) 已接入 API2，历史 0.7.0 属于 API1。托管安装与更新另看 [Hub API2 接入说明](docs/HUB-API2.md) 和 [测试记录](docs/TESTING.md)。
- 官方上游：`SheepSheepLab/MieMie-Preset-Manager`。
- Extension / Product ID：`miemie.preset-manager`；本分支 MieMie Hub Runtime API：`2`，正式 0.7.0 的 API1 记录保持历史范围。

运行时需要宿主的原生预设管理器、事件总线、请求头、Chat Completion 设置，以及 Tavern Helper 的 `getTavernVersion()`、`builtin.promptManager`。缺少能力时在写入前停止。Hub 可选；不要求用户安装 Node.js，不从 CDN 加载业务代码。

<details>
<summary>独立悬浮球、Hub 入口与窗口行为</summary>

1. 准备可恢复的预设备份，在目标酒馆的 Tavern Helper 脚本库中导入 JSON，只启用一个实例。
2. 未运行兼容 Hub 时，点击可拖动的独立悬浮球打开窗口。入口可贴靠左、右边缘，位置按比例保存。点击底部「返回」收起窗口。
3. 本分支运行于 Hub Runtime API2：独立入口收起，从 Hub 打开“咩咩预设管理”；用户可开启通过 `registerNativeWindow` 注册的原生入口。蜂窝与 Native 共享 Controller／View／Panel，Hub 退出后按完成边界恢复 Standalone。历史 0.7.0 使用 API1／Shortcut，对应历史发行附件与记录。
4. 按 [Testing](docs/TESTING.md) 在目标 ST 版本上验证，记录 ST commit、Tavern Helper 和 Hub 的实际版本。

窗口随可用空间调整，保留正式 PNG 图标和底部「返回」操作。Native / Floating Presentation 来源、入口分工和验证范围见 [Application Presentation](docs/APPLICATION-PRESENTATION.md) 与 [Presentation Review](docs/PRESENTATION-REVIEW.md)。

</details>

## 开发与贡献

感谢 git-yafaya 在 [PR #6](https://github.com/SheepSheepLab/MieMie-Preset-Manager/pull/6) 中提出整理安装说明和版本公告的建议。

咩咩预设管理是 SillyTavern 原生 Chat Completion Preset 与 Prompt Manager 的管理前端，提供预设切换、导入导出、完整复制，以及 Prompt 编辑、排序和开关。同一份脚本共用 Core、UI 和 Hub Adapter，适配 PC / 手机及 Standalone / MieMie Hub。

正式需求见 [PRODUCT_PLAN.md](docs/PRODUCT_PLAN.md)，协作规则见 [CONTRIBUTING.md](CONTRIBUTING.md)。实现边界见 [Compatibility Notes](docs/COMPATIBILITY.md)，自动测试结果及 18 项真实宿主验收清单见 [Testing](docs/TESTING.md)。未覆盖需求仍是待解决项。

反馈问题时请提供版本、操作步骤和已脱敏的复现数据。请勿上传完整个人预设、请求头或聊天记录。

## 源码与构建

要求 Node.js `>=22`、npm。依赖版本由 `package-lock.json` 固定，在仓库根目录执行：

```sh
npm ci
npm run build
npm run test:package-v1
npm run test:browser
```

`npm run build` 执行严格 TypeScript 检查、Node 测试、脚本打包和语法检查。`npm test` 只转译并运行 Node 测试；`npm run check` 只检查生产源码类型。浏览器测试使用 Playwright `1.62.1`，默认启动本机 Chrome；使用 Playwright Chromium 的方法见 [Testing](docs/TESTING.md)。

构建输出位于 `delivery/`。从 **0.2.1** 开始提供 MieMie GitHub Extension Package v1：正式 `manifest.json`、ASCII 文件名 Extension JSON、`MieMie-Extension-update.json` 和 `SHA256SUMS` 均由构建生成或校验。兼容 Hub 可以从本仓库识别、安装、检查更新，并对后续符合 Package v1 的版本原地更新。自动契约与隔离真实 ST / Helper 的包安装、更新及持久回读已有验证；本轮重点覆盖正式 0.5.0 → 0.5.1 的启用与停用实例。测试范围、公开网络复核及浏览器限制见对应 Release Notes；不据此宣称所有浏览器 CORS 或第三方环境均已验收。Managed Package 与 Hub Runtime 接入是两项独立能力。

`manifest.json` 是发布与 Runtime Display Identity 的共同来源；Runtime 顶层图标仍使用内嵌正式 PNG，Launcher 短文本 fallback 为“预设”。Manifest author `SheepSheep` 表示 Founder / Project Initiator / official product author；`SheepSheepLab` 是官方 GitHub 开发、维护与发布命名空间。louisSSR 保留真实 Contributor 身份、贡献版权与提交记录。标准元数据只记录 Asset 名称、原始字节大小与 hash，下载来源由 GitHub Release API 决定。SHA256SUMS 是辅助检查，不能替代 GitHub digest。

`preset-manager.js`、`preview.js`、`preview.html` 由构建生成；预览使用人工演示数据和内存适配器，不能作为真实酒馆运行证据。历史 1.0.0 见 [正式发行说明](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.0.0)；历史发行说明见 [0.7.0](docs/RELEASE-0.7.0.md)；[0.6.0](docs/RELEASE-0.6.0.md)、[0.5.0](docs/RELEASE-0.5.0.md)；[0.2.3](docs/RELEASE-0.2.3.md)、[0.2.2](docs/RELEASE-0.2.2.md)、[0.2.1](docs/RELEASE-0.2.1.md) 保留历史范围。

| 文件 | 职责 |
| --- | --- |
| `contracts.ts` / `model.ts` | 原始对象类型、验证、分类与局部 Prompt 操作 |
| `st-adapter.ts` | ST 能力检查、版本差异、磁盘回读、并发及失败处理 |
| `controller.ts` | 草稿、互斥操作、状态与内存备份 |
| `ui.ts` / `styles.ts` / `icons.ts` | PC／手机共用交互、样式与 SVG |
| `dual-mode.ts` | 单个业务实例的 Hub／独立入口生命周期 |
| `index.ts` | Tavern Helper 脚本启动与停用 |
| `preview.ts` | 本地演示入口，不进入交付脚本 |
| `build.cjs` / `tests/` | 构建、数据与宿主契约测试、浏览器检查 |

## 升级与历史记录

各版本的改动和下载文件见 [Releases](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases)。以下保留早期绑定规则、操作细节和当时的测试结论，旧附件仅供查阅。

<details>
<summary>版本索引、旧版下载与迁移细节</summary>

> **1.2.2** 修复标签隔离影响正文美化的问题，精简默认隔离名单，略微压暗面板底色。正式安装包见 [GitHub Release](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.2)。Hub 0.9.0 起支持 Extension API2，机器包沿用 Package v1。运行与安装的独立验证见 [Hub API2 接入说明](docs/HUB-API2.md)。

- 历史版本 `1.2.2`。变更和正式附件见 [1.2.2 发行说明](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.2)。
- [1.2.1 发行说明](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.1)记录了酒馆助手最大化上下文时误报原生预设未保存的修复。
- [1.2.0 发行说明](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.0)记录了预设下载、低思考模式、世界运行报告引擎和按预设保存工具设置。
- [1.1.0 发行说明](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.1.0)记录了 ST 1.14 至 1.19 兼容更新。
- 已发布历史版本：`0.7.0`，GitHub **Stable Release**。批量迁移简化、单条目自动分类与独立窗口定位修复见 [Release 0.7.0](docs/RELEASE-0.7.0.md)；完整绑定规则见 [Binding](docs/PER-CHAT-PRESET-BINDING.md)。

## 0.7.0 批量迁移、分类与窗口定位

无同名条目统一选择一次插入位置，只有同名项逐项核对；全部同名时直接进入核对。保持来源顺序，最终仍暂存并统一保存。单个符合已有标题规则的条目即可形成分类。独立悬浮球重复打开保持窗口位置，保留展开、收回及 Hero 动画。实现与测试见 [Batch Migration UX](docs/BATCH-MIGRATION-UX-DEVELOPMENT.md) 和 [Standalone Position](docs/STANDALONE-POSITION-DEVELOPMENT.md)。

## 0.6.0 每聊天绑定与生成可靠性

每个真实聊天保留独立预设绑定，默认只用于新聊天初始化与确认删除后的回退。原生切换双向同步，重命名、刷新与重启保持绑定，复制和新建聊天分别初始化。修复斜杠命令后发送阻断、工具续接误取消、自动上下文冲突及加载取消问题。Hub Esc 与未确认社区问题见 [Known Issues](docs/KNOWN-ISSUES.md)。

## 0.5.1 条目预览优化（历史）

查看条目内容时，“返回迁移”不再默认高亮，键盘导航仍显示焦点。窄屏预览按迁移主页面宽高的 95% 居中显示；宽屏来源预览位于左侧、目标预览位于右侧。打开和关闭复用对比合并窗口的中心动画，保留父页面上下文。Owner 已完成人工 UI 验收；本轮没有新的 Safari Computer Use 实测。详见 [Release 0.5.1](docs/RELEASE-0.5.1.md)。

## 0.5.0 条目迁移与批量合并

从“更多预设操作 → 预设条目迁移”选择已保存的来源预设，目标保持当前预设。支持单选或多选条目、同名对比、仅覆盖提示词或覆盖全部受支持属性、不同名新增、顶部／底部／分类末尾插入，并保留原标题。来源始终只读；确认后进入 Dirty / Pending，最终通过主界面“保存修改”统一写入。取消当前草稿不会撤销此前已确认的待保存修改。

本版包含统一选择框、条目预览、分层子窗口、展开／收起动画、长列表及保存比较性能优化，以及 Standalone Escape 层级修复。正式范围、验证证据与限制见 [Release 0.5.0](docs/RELEASE-0.5.0.md)。Hub 模式暂时请使用界面上的返回、取消、关闭按钮，避免 Esc 使未确认草稿丢失。

## 0.2.3 兼容语义与界面调整（历史）

0.2.3 收口 Owner 已完成真实使用验收的 Candidate：Copy／Detach／Delete 独立资格、原生一致的 Detach、保守的物理 Delete、Standalone／Shortcut 的固定本地 SVG 回退，以及统一的选中项定位菜单和滚动边缘阴影。升级前已从源码逐字重现 Owner 测试包。历史公开发行保留；本轮范围与验证见 [Release 0.2.3](docs/RELEASE-0.2.3.md)。2026-10-08 最终补验结论为 A：**18 PASS / 0 PARTIAL / 0 FAIL**。真实 MPM Export 文件、ST Native Re-import 及编辑后导出未知字段保留均通过；三阶段结构与语义一致，本样本无 Native 字段规范化变化。其余15项按原版本/证据范围复用。完整18项矩阵及结项依据见 [Final Closeout Review](docs/PHASE1-CLOSEOUT-0.2.3.md)。本次验收文档发布于 v0.2.3 Release 之后，不属于原 v0.2.3 Tag 的文档内容；历史 Tag 与 Release Assets 保持不变。Issue 的实时状态以 [Issue #1](https://github.com/SheepSheepLab/MieMie-Preset-Manager/issues/1) 为准。

[MieMie-Preset-Manager-Extension-0.7.0.json](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/download/v0.7.0/MieMie-Preset-Manager-Extension-0.7.0.json)

[Release Notes](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v0.7.0) · [仓库交付文件](delivery/MieMie-Preset-Manager-Extension-0.7.0.json)

</details>

<details>
<summary>Foundation 与 API2 当时的验收范围</summary>

- 适配范围：原版 ST `1.14` 至 `1.19`，有启动时能力检查。1.1.0 按各系列官方标签与酒馆助手 4.11.3 验收。历史 Foundation 实机为 **ST 1.18.0 + Helper 4.11.2 + Hub 0.8.1 + Safari 26.6 / macOS 26.6**，只对应当时的 0.1.2 包。2026-10-08 新证据确认正式 **0.2.3 + ST 1.19.0 (`7e8663c`) + Helper 4.11.3** 的代表性桌面路径与 **iOS Simulator Mobile Safari** 操作；Owner 另确认移动长按排序、统一保存、刷新持久化、切换及普通列表滑动到底且不改变顺序。物理手机、完整补丁/第三方生态矩阵未验。

此前 Foundation 交付包的实机已验证 Standalone / Hub 正式 PNG 入口、单实例、打开／关闭／重开、预设读取与切换、完整测试副本、Prompt 标题取消／保存、Toggle／复制／排序、导出及刷新持久化，草稿跨关闭和 Hub 停用／重新接入保留。11 份原始预设逐字未改变，未发现数据损坏。RH-01 曾出现一次 Hub 打开超时，根因未确认；后续同环境复核未再次复现，当前不作为 Foundation Merge blocker，继续观察。本阶段的统一保存与 Presentation 已通过 Maintainer Review；升版本前内容基线 SHA-256 为 `2c84664207849af59460b81c50cf4b46fedcbd16c255422e38f3720dad2b792a`。以上带环境记录的实机结果仍只适用于原 Foundation 包，不扩大为完整 Phase 1 或新版的全面实机验收。完整范围和证据见 [Real Host Validation](docs/REAL_HOST_VALIDATION.md)。

## API2 新版候选审核

最低 Runtime 要求、Standalone 与 Package v1 边界见 [1.0.0 正式发行说明](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.0.0)。开发候选的既有结果见 [API2 Pre-Main](docs/TESTING.md#api2-pre-main2026-10-20)，正式在线安装与更新另行验收。

</details>

## 授权 / Licensing

软件代码采用 **GNU General Public License v3.0 or later**（SPDX：`GPL-3.0-or-later`）。[LICENSE](LICENSE) 保留完整、未修改的 GNU GPL v3 正文；本说明明确“或任何后续版本”选项。遵守 GPL 即可使用、修改、Fork、再分发、商业使用代码，并对自己的 GPL Fork 收费。在适用法律允许的范围内，除另有明确约定外，本软件不提供任何担保。

分发受 GPL 覆盖的软件时，须随附许可副本，并保留适用的版权、许可及无担保声明。分发修改版本时，须显著标明修改事实及相关日期，并按照 GPL 的要求提供对应源码及必要的构建材料。详见[署名与分发 / Attribution](ATTRIBUTION.md)。

Software code is licensed under GNU GPL version 3 or, at your option, any later version. This software is provided without warranty to the extent permitted by applicable law, unless otherwise expressly agreed. Contributor authorship and copyright notices remain intact. Contributions remain copyright of their respective contributors unless otherwise stated.

When distributing GPL-covered software, you must include a copy of the license and preserve all applicable copyright, licensing and no-warranty notices. When distributing a modified version, you must prominently state that you modified it and give the relevant date. You must provide the Corresponding Source and necessary build materials as required by the GPL.

点击面板标题或左上角图标，打开「关于与许可」。版本、[贡献者与致谢](AUTHORS.md)、开源许可证、品牌与素材、第三方声明均可离线查看。

SheepSheep 是 Founder / Project Initiator；SheepSheepLab 是官方 GitHub 开发、维护与发布命名空间。社区 Contributor 保留自己的贡献者身份，包括 louisSSR 的真实历史贡献、版权与提交记录；品牌政策统一不改变贡献归属。

“咩咩”与“MieMie”是地位同级的中文、英文官方品牌，书写顺序不表示主次。品牌、Logo、角色形象及指定视觉资产不因代码采用 GPL 自动开放；当前保留素材包括 `assets/preset-manager-icon.png`、`assets/story-director-icon.png`、`assets/polisher-icon.png` 和 `assets/notice-avatar.png`。`assets/` 中的软件代码仍按相应许可处理。这些 PNG 内嵌为 Base64 也不意味着自动取得 GPL 素材授权。

第三方独立 Fork 应使用自己的产品名称、Logo、Icon 与主要视觉身份，明确第三方身份；未获单独素材授权时移除或替换保留 PNG。About / README / Credits 中真实的 “Based on MieMie Preset Manager” 和 “Compatible with MieMie Preset Manager” 等说明允许出现在免费或收费产品中，但不得暗示官方背书。免费原样转载含保留素材的官方包应保留声明并标明官方来源与转载者身份；默认素材许可不授权收费转售该含图包。以上品牌／素材边界不向 GPL 代码附加限制，历史发布版本按其发布时适用的许可处理。

品牌与素材政策已同步至 **MieMie Brand Policy v2.0（2026-09-24 生效）**。详细范围见以下文件；第三方测试源码与夹具继续保留上游许可。

- [品牌身份与正常引用规则](BRAND.md)
- [指定 PNG 的来源与素材使用范围](ASSETS-LICENSE.md)
- [第三方声明](THIRD_PARTY_NOTICES.md)
- [测试夹具来源](tests/fixtures/README.md)
