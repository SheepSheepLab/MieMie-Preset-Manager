# 更新公告 / Update Notices

> 返回项目主页：[README.md](README.md) · 全部正式发行版：[GitHub Releases](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases) · 已知问题：[KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md)

这里集中记录 **MieMie Preset Manager（咩咩预设管理）** 的版本更新公告、升级避坑说明与历史里程碑。

---

## 📢 最新公告：v1.2.2

- **发行页**：[GitHub Release v1.2.2](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.2) · [完整发行说明](docs/RELEASE-1.2.2.md)
- **直接下载**：[`MieMie-Preset-Manager-Extension-1.2.2.json`](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/download/v1.2.2/MieMie-Preset-Manager-Extension-1.2.2.json)
- **安装方式**：在 **MieMie Hub** 扩展中心一键更新，或将上方 JSON 导入 **Tavern Helper（酒馆助手）全局脚本**。

### 本次更新内容

- 🐛 **修复标签隔离误伤正文美化**：开启「标签隔离」后，正文里的定位、平行线、语气等标签现在可以正常匹配美化，同时思维链中的标签示例仍会被安全隔离（同时适配有正文包裹标签和无包裹标签的回复）。
- ⚡ **精简默认隔离名单**：默认隔离名单精简至 15 项；如需屏蔽其他标签，可在「预设工具 → 隔离标签」中按当前预设自定义添加并保存。
- 🎨 **视觉微调**：保留原有紫色主题，略微压暗面板底色、页眉与页脚，长时间编辑更柔和。
- 🔌 **运行说明**：支持 MieMie Hub `0.9.0+`（Extension API2 / Package v1），独立接入与验证边界见 [Hub API2 接入说明](docs/HUB-API2.md)。

<details>
<summary>查看 v1.2.2 校验信息（SHA-256）</summary>

- 正式脚本 SHA-256：`6b45bdfa8f940ef69c151df6ce29881e40a5f02e1faab605f79c903f653b348c`

</details>

---

## ⚠️ 升级与迁移注意事项

在跨大版本升级前，建议先导出一份可恢复的预设备份，并确保酒馆助手中**只启用一个预设管理实例**。

- **从 `1.0.0+` 升级到 `1.2.2`**：直接在 MieMie Hub 扩展中心一键更新，或重新导入新版 JSON 覆盖即可，预设与绑定无缝保留。
- **从 `0.7.0` 及更早版本升级（API1 → API2）**：`1.0.0` 起主线已切换至 **MieMie Hub Runtime API2**（需 Hub `0.9.0+`）。如果仍在使用旧版 API1 环境，可暂时停留在历史稳定版 [v0.7.0](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v0.7.0)（[仓库交付文件](delivery/MieMie-Preset-Manager-Extension-0.7.0.json)）。
- **聊天绑定保留规则**：
  - 从 `0.6.0` 及以后升级：**完整保留**已有的每聊天独立绑定（`binding-v2`），修改全局默认不会覆盖已有绑定。
  - 从 `0.5.1` 及更早版本升级：旧绑定数据不再自动迁移，旧聊天首次进入时会按新规则重新绑定。
- **旧手动 `0.2.0` 版本迁移**：Hub 无法自动识别缺少 `repository` 的 `0.2.0` 旧脚本，请先备份旧脚本与预设 → 停用并手动移除旧脚本 → 再安装当前版本（业务数据与预设保存位置不变）。

---

## 🗂️ 版本总览

| 版本 | 状态 | 核心更新摘要 | 详细链接 |
| --- | --- | --- | --- |
| **1.2.2** | 当前正式版 | 修复标签隔离影响正文美化，精简默认隔离名单至 15 项，压暗面板底色 | [Release](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.2) · [本地说明](docs/RELEASE-1.2.2.md) |
| **1.2.1** | 补丁修复 | 修复酒馆助手开启「最大化预设上下文长度」时误报原生预设未保存 | [Release](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.1) · [本地说明](docs/RELEASE-1.2.1.md) |
| **1.2.0** | 功能更新 | 新增官方预设与正则下载、低思考模式、标签隔离、世界运行报告引擎，预设工具按预设独立保存 | [Release](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.2.0) · [本地说明](docs/RELEASE-1.2.0.md) |
| **1.1.0** | 兼容更新 | 完整适配原版 SillyTavern `1.14` 至 `1.19` 与酒馆助手 `4.11.3` | [Release](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.1.0) |
| **1.0.0** | 架构升级 | 正式切换至 MieMie Hub Runtime API2，明确 Standalone 与 Package v1 边界 | [Release](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v1.0.0) · [API2 说明](docs/HUB-API2.md) |
| **0.7.0** | 历史稳定版 (API1) | 批量迁移简化、单条目自动分类、独立悬浮球重复打开定位修复 | [Release](https://github.com/SheepSheepLab/MieMie-Preset-Manager/releases/tag/v0.7.0) · [本地说明](docs/RELEASE-0.7.0.md) |
| **0.6.0** | 历史版本 | 新增「每聊天独立预设绑定」、原生双向同步与生成安全保护 | [本地说明](docs/RELEASE-0.6.0.md) · [绑定规则](docs/PER-CHAT-PRESET-BINDING.md) |
| **0.5.1** | 历史版本 | 优化迁移条目预览布局（窄屏居中 / 宽屏左右对照）与焦点交互 | [本地说明](docs/RELEASE-0.5.1.md) |
| **0.5.0** | 历史版本 | 新增跨预设条目迁移与批量合并、长列表与保存比较性能优化 | [本地说明](docs/RELEASE-0.5.0.md) |
| **0.2.3** | 历史版本 | Copy / Detach / Delete 独立语义、选中项定位菜单、Phase 1 实机结项 | [本地说明](docs/RELEASE-0.2.3.md) · [结项复核](docs/PHASE1-CLOSEOUT-0.2.3.md) |
| **0.2.1–0.2.2** | 历史版本 | 引入 MieMie GitHub Extension Package v1 打包规范与早期迭代 | [0.2.2](docs/RELEASE-0.2.2.md) · [0.2.1](docs/RELEASE-0.2.1.md) |
| **0.2.0** | 早期版本 | 早期手动导入版本（旧身份格式，见上方迁移说明） | [本地说明](docs/RELEASE-0.2.0.md) |

---

## 📜 近期重要版本详情

### v1.2.1（修复误报未保存）

- 🐛 修复酒馆助手开启「最大化预设上下文长度」时，打开管理器误报原生预设存在未保存修改的问题。
- ⚡ 当原生界面确实存在未保存修改时，打开面板会自动恢复当前预设的已保存内容，避免覆盖预设文件。

### v1.2.0（预设下载、按预设工具配置与对话状态引擎）

- ✨ **官方预设与正则下载**：在「更多预设操作 → 预设下载」即可浏览官方预设、配套正则、发布日期与更新日志，支持一键下载并自动绑定正则（导入前自动校验文件大小与 SHA-256）。
- ✨ **按预设独立保存工具设置**：「预设工具」与「预设参数设置」并排显示，每个预设单独记忆开关与自定义提示词；新增「低思考模式」与「标签隔离」。
- ✨ **三大对话状态引擎**：协同提供「好感度引擎」「状态栏引擎」与新增的「世界运行报告引擎」，状态栏和世界运行报告的增量提示词均可在面板内直接编辑。
- ⚡ **咩咩预设智能默认**：普通预设默认仅启用「标签隔离」；带有「📜说明」与 SheepSheep 署名的咩咩预设默认启用低思考模式、工具调用回复与三大状态引擎（未填最大回复长度时默认使用 `64000`）。
- ⚡ **条目视觉与分组**：关闭的条目自动变暗，开启时增加扫光反馈；Emoji 前缀自动分组更清晰。

---

<details>
<summary>📂 展开查看早期里程碑（0.7.0 / 0.6.0 / 0.5.x）与历史验收基线</summary>

### v0.7.0（批量迁移、单条目分类与窗口定位）

- ⚡ 无同名条目统一选一次插入位置，仅同名冲突项逐一核对；全部同名时直接进入核对并保持来源顺序。
- ✨ 单个符合标题规则的条目即可自动形成分类，方便配合「复制条目」快速搭建预设。
- 🐛 修复独立悬浮球重复打开时窗口跳回屏幕中央的问题，保留展开/收回与 Hero 动画（详见 [Batch Migration UX](docs/BATCH-MIGRATION-UX-DEVELOPMENT.md)、[Standalone Position](docs/STANDALONE-POSITION-DEVELOPMENT.md)）。

### v0.6.0（每聊天独立绑定与生成可靠性）

- ✨ 每个单人或群聊文件首次进入时记录独立预设绑定，原生选择与管理器双向同步。
- 🐛 修复斜杠命令后发送阻断、工具续接误取消、自动上下文冲突与加载取消问题。

### v0.5.0 / v0.5.1（条目迁移、预览与性能）

- ✨ 新增跨预设条目迁移，来源预设始终只读，支持单选/多选、同名对比覆盖（仅覆盖提示词或覆盖全部受支持属性）与顶部/底部/分类末尾插入。
- ⚡ 优化长列表与保存比较性能；0.5.1 调整窄屏/宽屏预览布局与焦点体验（Hub 模式下请优先点击界面内的返回/取消/关闭按钮，避免 Esc 键冲突）。

### 历史兼容性与验收基线归档

- **官方适配范围**：原版 SillyTavern `1.14` 至 `1.19`（含启动时宿主能力检查），`1.1.0` 起按各系列官方标签与酒馆助手 `4.11.3` 验收。
- **API2 候选审核**：开发候选既有验证见 [API2 Pre-Main](docs/TESTING.md#api2-pre-main2026-10-20)；完整自动化与真实宿主清单见 [Testing](docs/TESTING.md)。
- **0.2.3 实机结项（2026-10-08）**：最终补验结论为 A（**18 PASS / 0 PARTIAL / 0 FAIL**，确认桌面路径与 iOS Simulator Mobile Safari 关键操作），详见 [Final Closeout Review](docs/PHASE1-CLOSEOUT-0.2.3.md) 与 [Issue #1](https://github.com/SheepSheepLab/MieMie-Preset-Manager/issues/1)。
- **早期 Foundation 实机基线**：ST 1.18.0 + Helper 4.11.2 + Hub 0.8.1 + Safari 26.6 / macOS 26.6（内容基线 SHA-256 `2c84664207849af59460b81c50cf4b46fedcbd16c255422e38f3720dad2b792a`），详见 [Real Host Validation](docs/REAL_HOST_VALIDATION.md)，仅对应原 Foundation 包范围。
- 物理手机全矩阵及第三方魔改宿主未做全量实机覆盖，具体边界请参阅 [Compatibility Notes](docs/COMPATIBILITY.md)。

</details>
