# 文案智剪·Remotion 轨道与内嵌视频/音频搜索 需求文档（草案）

- 日期：2026-12-02（**2026-12-04 补记**：半透明/不透明产物契约、渲染含声音、宿主集成方式细化（utilityProcess/Chromium 复用/卡内预览）与 spike 清单，见 §3、§7）
- 需求来源：用户口述三条（原文编号 1、2、4，本文按「需求一/二/三」组织）；2026-12-04 用户补充：第四轨 Remotion 用于动画效果与图片叠加，产物可为**半透明或不透明**视频，且渲染产物**可含声音**（指 Remotion 渲染后产物内的音频）
- 状态：**草案**——含待裁决项（见 §7），裁决前不动工。**2026-12-06 实施对齐记录见 §10**（部分能力已按用户裁决先行落地，形态与本文档有差异，以 §10 为准）
- 关联现状：[tintin-openfilm-port.md](tintin-openfilm-port.md) 补记㉖–㛝（步骤重排/A-Roll 轨/导出音频口径）、[tintin-iron-rules.md](tintin-iron-rules.md)（铁律 12：四类依据）

---

## 0. 背景与目标

文案智剪当前是「四源四轨」：每镜的视频源 ∈ 素材绑定（`clipGroups`）/ AI生成（`slots.gen`）/ 在线搜索（`slots.stock`）/ A-Roll 整体轨（`tab.arollTrack`，tab 级）。合成方案按 `resolveShotTrack` 逐镜取轨，导出落四条剪映视频轨。

本需求新增两个方向的能力：

1. **Remotion 轨道**：用集成进客户端的 Remotion，以「图片 + 文字」合成带版式动画的视频素材，作为第五条逐镜视频源；
2. **搜索面扩展**：在线搜索不再只认第三方来源，并让客户端内嵌「视频搜索 + 音频搜索」，搜到的素材可直接编排进方案（视频轨/BGM 轨/音效轨）。

目标：在**不引入服务端新依赖**的前提下，让「无素材镜」有第三种低成本画面来源（图文动画），并让素材获取从「点选下载」升级为「搜索→试听→编排」。

---

## 1. 名词

| 术语 | 含义 |
|---|---|
| 源 / 轨 | 镜头画面来源；§2 现为 4 类，本需求扩为 5 类（+remotion） |
| Remotion 模板 | 一组 React 组件 + 默认 props，决定图文动画版式（标题卡/逐字/卡片流/进度条等） |
| 内嵌搜索 | 客户端面板内完成的检索（不跳外部浏览器），结果可试听/预览并直接落轨 |
| 非第三方视频 | 非 Pexels/Pixabay 等外部图库：自有素材库、自有 CDN/直链 URL、服务端下载通道 |

---

## 2. 现状与差距（代码事实）

| 关注点 | 现状 | 差距 |
|---|---|---|
| 轨道模型 | `ShotTrackSlots = { gen?, stock?, aroll? }`（`opsStoryboardLogic.ts`）；`resolveShotTrack` 优先级：标记 AI > 素材绑定 > gen > stock（`copywritingMontageTrackLogic.ts`） | 无 remotion 槽位与优先级 |
| 生成入口 | `useShotMaterialGen`：AI生成/在线搜索两轨；`TrackBatchBar` 按轨道跑批 | 需新增 Remotion 组与批量生成 |
| 在线搜索 | `useOnlineStock` 走服务端 `/stock_search`（Pexels/Pixabay 类），结果 `slots.stock` | 无「非第三方」来源；无内嵌音频搜索 |
| 音效/BGM | 镜级 AI 音效 `shot.sfxWavLocal`；BGM 走 `CopywritingBgmPickDialog` + 服务端曲库 | 搜索面窄，未与「内嵌检索→编排」统一 |
| 导出 | `trackKind ∈ aroll/material/gen/stock` → 四条剪映视频轨（`jianying-exporter.js`，行数基线 2230 锁定） | 需增第五条 `remotion` 轨（同时守住行数基线） |
| 素材库 | 服务端 `/material/*`（list/search/serve/import_plugin…）已有 | 客户端未把素材库并入统一搜索面 |

---

## 3. 需求一：Remotion 轨道（图片 + 文字动画）

### 3.1 用户故事

作为做图文类口播的运营，我手上只有产品图和文案，没有实拍/AI 视频；我希望能选一个版式模板，让客户端用图片+文字自动生成每条镜头的动画视频，和其他来源一样参与剪辑方案。

### 3.2 交互

1. 第③步「视频素材」分镜卡新增第 4 个轨道瓦片「Remotion」（与素材/AI/搜索并列），带复选标记（`markRemotion`，与 `markAI`/`markMaterial` 互不影响）。
2. 右栏新增「视频素材：Remotion」组：
   - 模板下拉（内置模板列表，来自本地 `remotion/templates/`，含缩略图与默认时长）；
   - 图片来源：默认取该镜**已绑定素材的图片**（`mediaType=image`）/ 产品图；缺图时提示并可打开素材选择；
   - 文字来源：默认取该镜 `shot_type + visual`（可编辑覆盖）；可选叠加关键词/字幕文本；
   - 时长：锁定为该镜时长（方案拟合后同样按 aroll 之外的规则缩放，见 §3.4）；
   - 按钮：「生成 Remotion 素材（当前镜）」+「批量生成」（只跑勾选且无产物的镜）。
3. 生成产物落本地缓存，瓦片可预览；失败原因逐镜就地显示（与 AI 生成同款失败 UX）。
4. **生成前预览（2026-12-04 补记）**：优先方案=瓦片内嵌 `@remotion/player` 即时预览（React-in-Vue 需 3 行挂载包装：容器 div + `createRoot`，引包代价约 +30KB gzip 级）；退化方案=宿主渲染低分辨率短预览 mp4（零新依赖但每次预览要跑真渲染）。两案在 spike S4 实测后定（§7.1）。

### 3.3 数据与契约（草案，待裁决）

- `ShotTrackSlots` 增 `remotion?: { local: string; templateId: string; props?: Record<string, unknown>; hasAlpha?: boolean }`（`hasAlpha`：2026-12-04 补记，半透明产物标记，供导出/合成侧识别）。
- `StoryboardShot` 增 `markRemotion?: boolean`（与 `markAI` 同款布尔标记；**上传服务端时按白名单处理**：`mark_remotion` 是否落库见 §7-Q3）。
- `resolveShotTrack` 优先级（建议）：`markRemotion && remotion` > `markAI && gen` > 素材绑定 > `gen` > `stock` > `remotion`（兜底），需与现有「标记轨优先」口径对齐。
- 导出：`trackKind` 增 `remotion`，剪映轨名「Remotion」；`jianying-exporter.js` 行数基线只减不增（铁律 4），新增代码需等价压缩。
- 生成实现（客户端本地渲染，不经服务端；2026-12-04 补记——**分层结论：UI 归媒体工具第四轨，引擎归客户端宿主**。媒体工具是浏览器渲染层，无 Node/Chromium/ffmpeg，`@remotion/renderer` 无法在其中运行，故渲染能力只能落宿主侧）：
  - 渲染入口放宿主侧，但**不在 Electron 主进程内联调用**：批量渲染每镜数秒至数十秒，主进程内联会卡整个壳。用 `utilityProcess`（Node 子进程 + MessagePort）跑渲染队列，主进程只转发进度/取消旗标；渲染进程崩溃不连累客户端（§7-Q2 建议同步更新）；
  - 浏览器复用：`@remotion/renderer` 支持 `browserExecutable` 指定浏览器可执行文件——优先指向 **Electron 自带 Chromium**，避免随包分发第二份 Headless Shell（约 150MB）；可行性 spike S2 实测（§7.1）；
  - 产物（2026-12-04 补记，按透明度分容器）：**不透明 → `.mp4`（H.264）**；**半透明 → `.webm`（VP9 + alpha，`imageFormat='transparent'`）**——mp4/H.264 无 alpha 通道，半透明必须走 VP9/WebM；半透明产物能否被剪映轨正常采认是 spike S3 的裁决输入；分辨率 1080×1920 或 1920×1080（跟随 `tab.layout`），30fps 或跟随 `tab.fps`，路径 `<cache>/copy-montage/remotion/<tabId>_<shot>_<template>_<hash>.<mp4|webm>`；
  - **渲染含声音（2026-12-04 用户补充）**：composition 内 `<Audio>`/音频序列由 `renderMedia` 原生混流进产物，宿主单次调用完成，无需额外封装；
  - 失败可重试；渲染超时/中断需可取消（复用现有停止旗标，宿主 utilityProcess 与主进程旗标同口径）。

### 3.4 与时长拟合的关系

`applyVoiceCoverFit` 现有规则：A-Roll 段「内在时长锁死」，其余段按旁白余量等比缩放。Remotion 产物是**按镜时长生成的确定产物**，建议与 A-Roll 同列为「锁死」或「允许 ±10% 缩放」——待裁决（§7-Q4）。

### 3.5 验收标准

- 单镜：选模板 + 图 + 文字 → 生成出可播放 mp4（半透明模板出 VP9/WebM），时长≈镜时长，瓦片可预览，产物写 `slots.remotion`（含 `hasAlpha`）；
- **半透明/不透明（2026-12-04 补记）**：模板声明透明度口径，产物容器与声明一致；半透明产物在方案预览与剪映轨中按 alpha 叠加可用（以 spike S3 结论为准）；
- **渲染含声音（2026-12-04 补记）**：带音频序列的模板渲染产物内含混流后的音轨，方案预览可听到；
- 批量：只处理勾选且无产物镜；中途取消勾选只取消未提交任务（与 AI 生成同口径，见补记㛛）；
- 方案：该镜按优先级被选中；导出后剪映出现「Remotion」轨，片段源裁剪与镜时长一致；
- 无图/无文字/模板缺失 → 显式报错，不静默兜底。

### 3.6 技术前置与风险

- **Remotion 许可证**：Remotion 对「公司/团队」使用有商业授权要求（个人免费）。本项目对外分发客户端，需先确认授权方式（§7-Q1，spike S1）；
- **打包体积/运行时**：Remotion v4 默认自带下载 Headless Shell（约 150MB）+ 平台 compositor/ffmpeg 二进制；优先通过 `browserExecutable` 复用 Electron 自带 Chromium 消掉浏览器增量，可行性 spike S2 实测（§7.1）；
- **半透明产物下游兼容（2026-12-04 补记）**：VP9/WebM alpha 产物在剪映轨与最终合成链路的表现未知（剪映对带 alpha 的 webm/mov 采认口径），spike S3 裁决；若剪映不支持，退化口径=半透明仅在客户端内合成时生效、导出剪映改带底色；
- **无头安全**（铁律 11）：渲染必须可无头执行，不得依赖图形窗口（Remotion Headless Shell/复用 Chromium 皆以无头方式驱动，utilityProcess 内天然无窗口依赖）。

---

## 4. 需求二：在线搜索支持「非第三方」视频

### 4.1 用户故事

作为运营，我公司自有素材在自建站点/网盘直链上，或已入库到服务端素材库；我希望搜索面板能把它们和第三方图库一起检出来直接用，而不是只能靠 Pexels/Pixabay。

### 4.2 范围（建议分三档，均并入同一搜索面）

| 档 | 来源 | 取数方式 | 备注 |
|---|---|---|---|
| A | 服务端素材库 | 现有 `/material/search`、`/material/list`、`/material/serve` | 已在客户端有零散入口，收进统一搜索 |
| B | 直链 URL（自有 CDN/对象存储） | 客户端输入或批量导入 URL 列表 → 宿主下载落盘 → 入轨/入库 | 需 URL 白名单与域名策略（§7-Q5） |
| C | 服务端下载通道 | 现有 `/material/web_download/*`（服务端抓取） | 适合站点不允许客户端直连的场景 |

明确**不在本次范围**：绕过登录/付费墙抓取、破解 DRM、批量爬站（合规红线，不做）。

### 4.3 交互

- 「在线搜索」面板顶部增加来源切换：第三方图库 / 素材库 / 直链（URL）。
- 直链档：粘贴 URL（支持多行批量）→ 解析标题/时长/体积 → 预览（能播则播，不能播给下载按钮）→ 下载入轨。
- 结果行统一字段：`title / duration / width×height / source / licenseNote`；第三方档保留原有 license 说明，直链档显示域名来源。

### 4.4 契约（草案）

- `slots.stock` 增 `source` 枚举扩展：`'pexels' | 'pixabay' | 'library' | 'direct' | 'server_download'`；
- 宿主新增/复用通道：`media:downloadUrl`（直链下载，带 referer/UA 可选）、`materialSearch`（已有）、`webDownload`（已有）；
- 入库：直链下载后可选择「顺手入素材库」（`POST /material/import_plugin` 或现有上传链路），失败不阻断入轨。

### 4.5 验收标准

- 素材库来源可检索、试听/预览、落轨；
- 直链下载成功 → 落盘 → 入轨可预览；下载失败（404/超时/非媒体）显式报错并保留 URL 供重试；
- 所有来源结果共用同一插入/编排入口（与需求三同一面板）。

---

## 5. 需求三：客户端内嵌「视频搜索 + 音频搜索」并支持编排

### 5.1 用户故事

作为剪辑者，我希望在客户端内就能同时搜视频和音频（BGM/音效），边听边挑，选中的直接排进对应轨道，不需要来回切外部网站和本地文件夹。

### 5.2 交互

1. 新增统一「素材搜索」面板（第③步与第④步可打开）：
   - 顶部 Tab：**视频** / **音频**（音效、BGM、人声参考）；
   - 过滤：来源（第三方/素材库/直链）、时长、画幅、标签；
   - 结果卡：缩略图（音频为波形/播放条）、时长、来源、试听按钮；
2. 编排动作：
   - 视频：插入为某镜的「搜索轨」素材（支持一镜多片追加）；或拖到时间轴占位；
   - 音频：设为该镜音效（写 `shot.sfxWavLocal`）／设为整条 BGM（写 BGM 轨）／设为参考音色（写参考样本）；
3. 批量编排：选中多条 → 「按镜顺序填充」（视频按勾选镜顺序入轨；音效按镜顺序），失败逐条回显。

### 5.3 契约（草案）

- 音频搜索来源：服务端现有音频库（`/audio/library*`）+ 直链；如需第三方音效源，须先确认可商用授权（§7-Q6）；
- 新增/复用通道：`audioLibraryList`、`audioLibraryUpload`（已有）、`audioDownloadTemp`（已有）；
- 编排写入沿用现有字段，不新增并行数据源（避免「两处真相」）：
  - 镜音效：`shot.sfxWavLocal / sfxDurSec`（现有）；
  - BGM：Step4 的 `bgmPaths`（现有按方案/按视频指派）。

### 5.4 验收标准

- 视频/音频 Tab 均可检索、试听、插入；插入后方案预览能听到/看到；
- 批量填充按顺序落轨，失败逐条提示；
- 面板关闭再打开保留上次过滤条件（会话内）。

---

## 6. 架构影响与实施分期

### 6.1 影响的模块（按现有分层）

| 层 | 文件/模块 | 改动 |
|---|---|---|
| 纯逻辑 | `copywritingMontageTrackLogic.ts` | 轨道枚举/优先级增 remotion；来源枚举扩展 |
| 纯逻辑 | `copywritingMontageStep4FxBgmLogic.ts` | 时长拟合对 remotion 的规则 |
| 编排 | `useShotMaterialGen.ts` | Remotion 生成/批量/停止/取消勾选（与 AI 同口径） |
| 编排 | `useOnlineStock.ts` / 新增 `useMediaSearch.ts` | 多来源搜索与直链下载 |
| 视图 | `CopywritingStoryboard.vue`、`TrackBatchBar.vue` | 第四瓦片、Remotion 组、搜索面板入口 |
| 视图 | 新增 `MediaSearchPanel.vue` | 内嵌视频/音频搜索与编排 |
| 宿主 | `channel-table.js` / 新 `remotion-ipc.js`（2026-12-04 补记：渲染入口为 utilityProcess 队列进程，主进程仅转发进度/取消旗标） | 渲染与下载通道（桥面须先登记 `scripts/bridge-surface.json`，铁律 16） |
| 宿主 | `jianying-exporter.js` | 第五条视频轨（守 2230 行基线） |
| 门禁 | `tintin-line-baseline.json` / `tintin-anchors.json` | 新增文件登记、锚点同步 |

### 6.2 分期建议

| 期 | 交付 | 依赖 |
|---|---|---|
| P1 | 需求二 A 档（素材库并入搜索）+ 需求三（视频/音频检索→落轨，来源先做素材库/音频库） | 无新依赖，可先落地 |
| P2 | 需求二 B/C 档（直链 + 服务端下载） | URL 白名单策略裁决 |
| P3 | 需求一 Remotion（模板 1–2 个 + 单镜/批量 + 第五轨导出） | spike S1–S3 出结论（授权 / Chromium 复用 / alpha 兼容，见 §7.1） |

---

## 7. 待裁决项（不做则不动工）

| # | 问题 | 建议 |
|---|---|---|
| Q1 | Remotion 商业授权（对外分发的客户端） | 先做 license spike（S1），确认可分发再进 P3；否则换开源等价方案（如 Motion Canvas） |
| Q2 | Remotion 渲染进程位置（宿主 vs 服务端） | **宿主（2026-12-04 方向确认：UI 归媒体工具第四轨、引擎归客户端宿主）**；实现走 utilityProcess 渲染队列，主进程不内联（离线可用、不增服务端依赖，代价=安装包增量，靠 S2 压） |
| Q3 | `mark_remotion` 是否随脚本落库（跨机保留勾选） | 建议落库（与 `mark_ai` 同口径），需服务端确认字段白名单 |
| Q4 | Remotion 产物参与时长拟合的规则 | 建议与 A-Roll 同为「锁死」，避免动画变速观感异常 |
| Q5 | 直链下载的域名白名单与安全策略 | 建议默认拒绝私网/本地地址、限制大小与类型，白名单可配置 |
| Q6 | 音频搜索的第三方来源与授权 | 建议 P1 只做自有音频库+直链；第三方音效源需授权证明 |
| Q7 | 半透明产物容器与下游采认（2026-12-04 补记） | 不透明默认 mp4（H.264）；半透明走 WebM（VP9 + alpha，`imageFormat='transparent'`）——mp4 无 alpha 通道；剪映/合成链路对 VP9 alpha 的采认以 spike S3 为准，不支持则半透明仅在客户端内合成生效、剪映导出退化带底色 |
| Q8 | 生成前卡内预览方式（2026-12-04 补记） | 优先 `@remotion/player` 内嵌即时预览（React-in-Vue 挂载包装）；退化=宿主渲染低清短预览 mp4。S4 实测后定 |

### 7.1 spike 清单（P3 动工前置，铁律 12：仅接受实测证据）

| # | 内容 | 裁决什么 | 关联 |
|---|---|---|---|
| S1 | Remotion License 评估：对外分发客户端（公司主体）的授权口径与费用 | 是否可用 Remotion，否则换 Motion Canvas 等开源方案 | Q1 |
| S2 | `browserExecutable` 指向 Electron 自带 Chromium 跑通 `bundle`+`renderMedia`（含退出码/崩溃隔离），测安装包增量 | 是否免打包第二份浏览器（约 150MB） | Q2 |
| S3 | 半透明产物（VP9/WebM alpha）在剪映轨与客户端内合成链路的采认表现 | 半透明需求是否全链路成立，或退化为仅客户端内合成 | Q7 |
| S4 | `@remotion/player` 在 Vue 渲染层的挂载与包体代价 vs 低清渲染预览的时延 | 卡内预览方案 | Q8 |

---

## 8. 不在本次范围

- 服务端新增合成/渲染依赖（Remotion 渲染放客户端）；
- 第三方平台登录态抓取、DRM 内容、批量爬取；
- 现有四轨导出行为变更（除新增第五条 remotion 轨与既有 A-Roll 音频口径保持补记㛝结论外，不改动）。

---

## 9. 验收总表（摘要）

| 需求 | 关键验收 |
|---|---|
| 一·Remotion | 单镜/批量生成可播 mp4；方案选中；剪映出现「Remotion」轨；失败显式 |
| 二·非第三方视频 | 素材库/直链/服务端下载三档可用；失败显式可重试；来源标注清晰 |
| 三·内嵌搜索编排 | 视频/音频均可检索试听；插入正确轨道；批量按序填充；过滤与会话状态保留 |

---

## 10. 实施对齐记录（2026-12-06）

> 基线：服务端 `imitate-milestone-20261014-347-gfb450140`（10.118.47.54:8000）+ 客户端 `tintin-dsh-desktop` master。逐项对照本文档与代码实测，差距与已实现形态如实记录；**本文档草案条款与本节冲突时以本节为准**，剩余批次动工前仍按 §7 待裁决流程。

### 10.1 需求一 Remotion —— 部分实现，形态与文档有差异

| 文档条款 | 实施状态 |
|---|---|
| 渲染通道（§3.3/Q2：客户端宿主 utilityProcess，不经服务端） | **实施走了相反方向：服务端渲染**。面板经 `/mg/templates`（模板列表）、`/mg/preview`（单帧 PNG）、`/mg/generate`+`/mg/status`（任务轮询）完成生成——离线不可用、零安装包增量。Q2 方向被实施取代，**是否追认服务端渲染为正式口径待裁决** |
| 交互形态（§3.2：第③步分镜卡第四瓦片 + 右栏「视频素材：Remotion」组） | **实施为单镜选取弹窗内编辑器**（RemotionStudioPanel：场景推荐 + 模板列表 + 单帧预览 + 生成绑定；弹窗默认 tab=素材库）；第四瓦片/右栏组未建 |
| 产物契约（§3.3：`{local, templateId, props?, hasAlpha?}`） | 实际 `slots.remotion = {url, local?, templateId, taskId, durSec}`；`props`/`hasAlpha` 未实现（半透明未做，Q7 未触及） |
| **默认绑定+勾选+独立第五轨（12-06 裁决，当日二次修正）** | 已实现：初版曾借道搜索轨（会冲掉已绑定素材，用户当即纠正）——修正为**独立第五轨**：生成产物下载落缓存 → `slots.remotion{url, local, templateId, taskId, durSec}` + `markRemotion` 自动勾选；`resolveShotTrack` 勾选最优先、无勾选作末位兜底；剪映导出第五条轨名「Remotion」（`JY_SEQ` 增项，行数基线 2230 守恒） |
| `markRemotion` 第四复选（§3.2/Q3） | ✅ 已实现：瓦片复选（有产物启用）+ 生成自动勾选；**落库（Q3）未做**——markRemotion 为客户端态，跨机不保留 |
| 批量生成（§3.2/§3.5） | 未实现（TrackBatchBar 无 remotion 组） |
| `resolveShotTrack` remotion 优先级（§3.3） | ✅ 已实现（勾选最优先 + 末位兜底；未下载完成不兜底） |
| 剪映第五条 remotion 轨（§2/§3.3） | ✅ 已实现（`trackKind='remotion'` → 轨名「Remotion」，行数基线守恒） |
| 时长拟合规则（§3.4/Q4） | 未实现 |
| spike S1–S4 | 未执行（渲染已走服务端，S2/S4 部分前提失效；S1 授权问题转移到服务端侧） |

### 10.2 需求二 非第三方视频 —— 未实现统一搜索面

- A 档素材库：以「单镜弹窗素材库 tab（12-06 起为默认 tab）+ 素材库面板」形态存在，**未并入在线搜索统一面**；来源切换未做
- B 档直链 / C 档服务端下载：未实现（Q5 白名单未裁决）
- `slots.stock.source` 枚举（§4.4）：未实现

### 10.3 需求三 内嵌视频/音频搜索编排 —— 部分实现

- 音频搜索：BGM 弹窗已有语义检索（`/audio/bgm/*`，"搜索音频（语义检索，如：激昂的背景音乐）"）；镜级音效 `sfx` 链路已有
- 统一「素材搜索」面板（视频/音频 Tab + 过滤 + 试听 + 批量按序编排，§5.2）：**未建**

### 10.4 本文档范围外、同期已实现（记录避免重复立项）

- 逐镜在线素材去重 `exclude_ids`（服务端 347 契约 + 客户端接入：query≤100、候选耗尽 502 业务态、单镜弹窗传全脚本已绑定集合）
- 自动绑定切片窗口错开（`planAutoBind` 跨镜避让同父源重叠窗口）
- 发布链路：内网 Gitea 双包上传（全量+最小）+ AA 上游镜像回退

### 10.5 剩余批次（动工前逐批裁决）

| 批次 | 内容 | 前置 |
|---|---|---|
| ①第五轨接入 | **✅ 已落地（2026-12-06）**：markRemotion 复选 + resolveShotTrack 优先级 + 剪映第五轨（守 2230 基线）。**未含**：时长拟合规则（Q4，动效产物暂按既有拟合行为）、mark_remotion 落库（Q3） | Q2 服务端渲染口径追认仍待裁决（已实施） |
| ②统一搜索面 | 需求二 A 档 + 需求三（视频/音频 Tab、过滤、批量编排；来源先素材库/音频库） | 无新依赖，可先落地 |
| ③直链 B/C 档 | 直链下载 + 服务端下载通道 + source 枚举 | Q5 白名单裁决 |
| ④半透明 | hasAlpha 契约 + 模板声明 + 下游采认 | Q7（spike S3 前提已因服务端渲染变化，需重估） |
