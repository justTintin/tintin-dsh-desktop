# TinTin 视频剪辑 × OpenFilm 移植说明(第三行形态)

状态:现行 · 依据:2026-10-18/23/24 用户裁决 + 官方 openfilm 0.2.7 源码(pin `b7673b5`)+ 实测(铁律 12/14) · 关联:[移植方案](tintin-migration-plan.md)、[验收追踪表](tintin-openfilm-alignment-acceptance.md)、[服务端兼容说明](tintin-openfilm-server-providers.md)

## 0. 本文范围

本文是**视频剪辑功能整体从 OpenFilm 移植的说明**:OpenFilm 是什么、我们采用哪种形态、页内三份桥面契约、影片视图、ACP 智能体、持久化、媒体 provider、技能、在线素材库、角色名册、**移植文件清单(锚点)**、生命周期与自愈、服务端契约、验收口径。后续任何视频剪辑相关改动以本文为唯一入口。

## 1. OpenFilm 是什么(上游资产)+ 功能全景盘点

OpenFilm 是开源 AI 视频智能体(仓库 `github.com/openfilm/openfilm`):Studio 编辑器(影片 = HTML 页面 + 时间线)+ 应用壳(聊天列驱动智能体写影片)。官方桌面端 = 编辑器与聊天**同一页编译**(`apps/desktop/shell`),经 `window.openfilmDesktop` 桥把 Studio 与聊天接起来。我们**不重写编辑器、不重写聊天**,以官方源码为资产移植。

**上游文档(功能全景的出处)**:`README.md` / `README.zh-CN.md`(产品全貌)、`apps/desktop/README.md`(桌面 = Studio + 聊天窗)、`packages/openfilm/README.md`(命令)、`packages/openfilm/MANUAL.md`(智能体手册)、`packages/openfilm/SPEC.md`(影片格式协议 0.1)、`skills/openfilm/SKILL.md`(技能)、各包 `CHANGELOG.md`。

### 1.1 功能全景 → TinTin 视频剪辑状态

| # | OpenFilm 功能(上游文档) | TinTin 集成 | 状态 |
|---|---|---|---|
| 1 | **film.html 格式**:`<section>`=轨道(第一条在最上)、片段=页面/视频/静态图/声音、`#t=12,18` 媒体选取、`at`/`speed`、样式定位、`overrides` 保留手工修改(README/Spec) | 官方 Studio 原样处理,格式不改 | ✅ 对齐(未改) |
| 2 | **页面契约**:`window.film.frame(t)` + `duration/ready/width/height`;唯一规则「同一 t 同一画面」(README/SPEC) | 官方运行时要价原样 | ✅ 对齐(未改) |
| 3 | **look 检查**(总览/单帧/区间、乱序重绘、页面错误/字体/缺失音频/截断文字) | 智能体在影片目录执行 CLI(ACP 子进程 cwd=影片) | ✅ 可用 |
| 4 | **Studio 编辑**:时间线修剪/切分、元素移动缩放旋转、文字/颜色/样式、字幕、画面内元素覆盖(README Studio 段) | 官方编辑器页内(原生视图) | ✅ 对齐(未改) |
| 5 | **带名版本 + 回退**(Studio 保存版本,git) | 官方 Studio 自带;数据在影片目录 | ✅ 对齐(未改) |
| 6 | **导出**:MP4/GIF/声音/分轨/字幕/静帧/幻灯片/透明背景(.webm/.mov)、FCP/Premiere/Resolve XML | 官方 Studio 导出面 | ✅ 对齐(未改) |
| 7 | **媒体面板(项目素材)** | Studio 左侧媒体面板(panel 不挂 assets) | ✅ 本轮修复 |
| 8 | **桌面聊天窗口**(Studio 旁的对话窗,接 Claude Code/Codex 等智能体;也可自带智能体 + 自己 key)(desktop README) | 官方聊天 UI(shell 页内)+ DSH ACP 智能体(模型走服务端) | ✅ 第三行形态 |
| 9 | **媒体生成 `openfilm get`**:配音/音乐/音效/转写字幕/图片/视频,provider 用自己的 key(README/get) | Studio 内建功能 → provider = TinTin 服务端(`openfilmCompat` 默认开,/v1 兼容);人的真 key 让位 | ✅ 服务端默认 |
| 10 | **命令**:`openfilm`(手册)/`open`/`look`/`render`(--4k/--blur/--alpha)/`get`/`doctor` | 智能体经 ACP 在影片目录执行(CLI 随包),TinTin 不改 CLI | ✅ 可用 |
| 11 | **技能**:`npx skills add openfilm/openfilm`,智能体按技能手册做片 | 随包原生技能(`resources/skills/openfilm`)+ 服务端技能合并;智能体 home 同步 | ✅ 本轮补齐 |
| 12 | **服务商设置**(Studio 设置→服务商,自己的 key) | 服务端默认注入;人的 key 自动让位 | ✅ |
| 13 | **SPEC 协议 0.1**(播放器/渲染器/编辑器实现方) | 我们只消费官方实现,不改协议 | ✅ 对齐(未改) |
| 14 | **在线素材库**(TinTin 自定义,上游无) | shell 页内抽屉 `/material/*` 代理 + 下载落项目 | ✅ 本轮重建 |
| 15 | **角色智能体**(TinTin 自定义,上游无) | ACP 预设名册(部署配置) | 🔶 实现中 |

口径:**第 1/2/4/5/6/13 项是官方原生能力,TinTin 只负责把它跑起来、不改造**;第 3/7/8/9/10/11/12/14 项是集成点(已对齐或已修复);第 15 项是唯一未完成项。任何偏离此表的视频剪辑功能,以本表的"状态"为准。

## 2. 集成形态裁决(第三行)

| 方案 | 结论 |
|---|---|
| 自绘聊天列(过渡版) | **退役**(2026-10-23) |
| 只嵌编辑器 | 不采用 |
| **第三行:Studio 官方聊天 UI + DSH ACP 智能体** | **采用** |

铁律落点:过渡版能力**一律以官方机制重建**(删过渡版 ≠ 删功能,2026-10-24 用户裁决);重建映射见 §12 与验收表。

## 3. 总体架构

```
主窗口(TinTin 客户端页)
  └─ 视频剪辑视图(client-ui mountOpenFilm)
       ├─ 原生视图(WebContentsView, 伺服 Studio 服务页 /open?key=…)
       │    └─ shell 页(官方两树编译): Studio 编辑器 + 官方聊天列
       │         ├─ window.openfilmHost   ← shell 页 bridge.ts(唯一宿主)
       │         ├─ window.openfilmDesktop ← shell 页 bridge.ts(聊天桥)
       │         └─ window.openfilmNative  ← studio-preload(系统面 IPC)
       └─ 加载遮罩 / 失败重试(底部日志条已删,见 §16.8)
       └─ 加载遮罩 / 失败重试
主进程(dsh-plugin-desktop-tintin)
  ├─ FilmAgentManager(每影片一个 dsh --profile acp 子进程)
  ├─ filmChat(.film/chat.json + .film/logs/*.jsonl)
  ├─ Studio 服务生命周期(start/attach/reconcile/teardown)
  └─ 统一日志 diagnosticLog(主进程/studio-renderer/宿主)
服务端(TinTin server 10.118.47.54:8000;2026-12-04 迁移自 192.168.111.31:8000):/llm(模型路由)、/v1(asr/tts 兼容)、/material/*、/skills
```

## 4. 页内桥面三契约

| 契约 | 归属 | 内容 |
|---|---|---|
| `window.openfilmHost`(StudioHost) | **shell 页 bridge.ts 唯一设置者**(preload 不再暴露迷你 host — 双宿主劫持选中上报的实障) | panel(不含 assets/setAssetsOpen)、agents、asks、folders、settings、developer、update、onSelection/onRefer/onHover/onCommand |
| `window.openfilmDesktop`(AppBridge) | shell 页 bridge.ts | agents/localAgents/chat/skills/asks/projectFiles/withPicture/highlightInStudio/draftRefsInStudio/assetsOpen/setAssetsOpen/onRefer/onSelection… |
| `window.openfilmNative` | studio-preload(contextBridge) | agents 注册表、localAgents(ACP 会话协议)、chat(持久化)、skills(清单/正文)、library(在线素材代理)、tintinFilmDir、capture/pickFolder/revealPath/prefs |

**关键判定(官方源码实证)**:Studio 的左侧媒体面板是否让位,由 `host.ts useHostPanel` 的 **`panel.setAssetsOpen` 是否存在**决定;我们不挂该成员 → 项目素材保留在 Studio 左侧面板,聊天列素材按钮改开在线素材抽屉。

## 5. 影片视图(client-ui)


**加载架构(2026-10-24 用户裁决)**: 舞台上的加载遮罩(note)在原生视图**隐藏**期间显示; 原生视图是独立表面(页面里的遮罩盖不住它), 因此在「页面桥就绪 + 页面已画出过一帧(主进程双 rAF 屏障)」两项都满足后才显示; 遮罩在显示视图之后才撤, 消除遮罩撤了但首帧未画的黑屏窗口期。
> 入口位置(2026-10-24 用户裁决, 终稿): **素材 / 技能 / 角色 三个入口全部在右侧聊天列的 composer 工具条内**(官方按钮同款样式, 注入式挂载); 无任何左侧/浮动入口。在线素材抽屉由素材按钮开合; 抽屉下移 40px 让开顶部栏。抽屉下移 40px: 顶部栏(上传/语言/更多等窗口 chrome 按钮)已有内容, 抽屉头部让开它, 避免 × 与 chrome 按钮重叠。


- **重绘推进(2026-10-24 报障, 二修)**: 1px 微调不足以触发合成器; 改为在页面加载完成与接管确认后**把子视图摘挂一次**(removeChildView/addChildView, 等价于用户切换视图/还原窗口) + 16px 边界往返; 三个时机: showStudio 后 / did-finish-load 后 / has-shell 命中后 200ms;

- **show 门旗(2026-10-28 报障根修, 方案 2)**: 挂载期 `syncBounds` 先于 `open()` 发出的 show 被主进程**静默忽略却照答 ok**(视图未创建), 客户端把 bounds 记入去重缓存 → open 之后同 bounds 的 show 全被吞、**视图永不挂载**; 未挂载页不跑 rAF, 双 rAF 就绪探针永挂, 启动卡「正在启动视频剪辑工作台…」直到窗口 resize 击穿去重(实机: 仅最大化/还原能救活)。修复 = `syncBounds` 加 `nativeOpened` 门旗(对齐浏览器视图的 opened 模式), `open()` 返回后放行并立即补发一次真实 show(先挂载、后轮询);

- 原生视图覆盖舞台;250ms 快轮询 `has-shell`(openfilmDesktop + #of-chat 双判定),命中即接管;
- **视图边界 = 舞台矩形, 不向上扩张**(2026-10-24 报障的机制): 曾经的 TOP_FILL=40 让原生视图侵入窗口 chrome 条, 抽屉头部压在标题栏拖拽区边界 → 双击触发窗口最大化、× 点击落到 chrome; 现在视图从舞台顶开始(2026-11-07 用户裁决: 底部日志条退役, 视图铺满舞台全高);
- **陈旧判定只在确认旧页时触发**(2026-10-24 报障修复):探测诊断须连续 3 次「readyState=complete 且无桌面桥」才请求清理 run.json;页面加载慢时**绝不重启**(否则会起第二个服务、视图闪切到别的界面);未命中兜底恢复过渡版;
- 顶部填充 40px(原生视图上移, 铺满舞台); 底部 22px 日志条已删(2026-11-07 §16.8);
- 未命中兜底:恢复过渡版聊天列 + 状态行;陈旧服务清理后由 `startStudio` 全新拉起。

## 6. 影片智能体(ACP)

- `dsh --profile acp --patch <channelHome>/tintin/film-agent.patch.yml`,每影片一个子进程;
- 补丁定义 provider(tintin-server, OpenAI 兼容)+ 模型(deepseek-v4-flash/pro),密钥占位 `sk-tintin-local`;
- 能力:steering(通知式)、cancel、setConfigOption、permission/elicitation 转发为官方审批卡/提问卡;
- 启动句柄用 **deferred**(禁止 bare `Promise.reject`:会触发 failLoud 退出主程序 — 2026-10-24 实障);
- 会话持久化:`session/resume`,失败回落新建;`FilmAgentManager.dispose()` 随 app 退出/崩溃路径执行。

## 7. 会话持久化

- `<影片>/.film/chat.json`(原子整写:{sessions,last,turns:[{turn,items}]});
- `<影片>/.film/logs/<turnId>.jsonl`(prompt/done/事件逐行);
- IPC 面 `desktop:chat:*`(load/sessions/turn/log/unsaved/ref-image/attachment/paths/snapshot/changes/undo/reveal);
- 轮次回执缓存:重载后恢复“运行中”会话,ack 后清理;
- 轮次撤销(0.3 官方语义,2026-11-07 用户裁决方案 1):`film-turn-changes.ts` 1:1 移植官方
  file-changes.mjs+chat-ipc 轮次生命周期——开工快照(文本按扩展名整读、其余文件 hard link 进
  `.film/cache/turn-files/<turnId>`、film.html 整读到 32MB),结算有变更回 `undoable:true`,
  `desktop:chat:undo` 回滚(新增进系统回收站、改动/删除写回、放不回的如实列 `missed`),
  开工中/可撤销各至多 8 份,淘汰与更换启动即放开遗留链。聊天侧(undone 标记/上一轮提示)
  由 vendored 0.3 聊天自带,零改动。
- 模型请求明细(0.3 的 calls 页签,2026-11-07 用户裁决方案 1):`film-model-calls.ts` 从 DSH
  子进程自己的会话日志重建(官方 agent-records.mjs 对各家 agent 的同款做法)——日志在
  `<agent home>/sessions/<projectSessionKey(cwd)>/session-<id>/session.v*.jsonl.zstd`,多帧
  zstd(Node 流式在帧边界停,按帧头格式逐帧 `zstdDecompressSync`);重放 system/user/
  assistant/tool/header 事件,每个带 usage 的 assistant/message 出一次请求(startedAt 落在
  prompt..done 时间窗才收),compactCalls 去重语义 1:1;轮次落定后 ~800ms 整写
  `<fileOf(turnId)>.model.jsonl`(64MB 上限+cut 行,同内容哈希跳过保读侧增量稳定),
  `film-chat.log` 按官方 readLog 融合读(偏移增量+ino 文件身份+callsCut)。usage 映射
  input=max(0,inputTokens-cacheRead)/cacheRead/cacheWrite/output/reasoning。**顺带修**:
  轮次 id 含冒号(local:xxx),此前日志/ref 图文件名未净化写成 NTFS ADS 流(`.film/logs/local`
  0 字节幽灵,unsaved 扫描恒空)——全面 fileOf 净化(冒号→-),prompt 行补 meta.turnId 供
  unsavedTurns 反解真 id,unsaved 恢复机制在 Windows 首次真正可用。

## 8. 媒体 provider(服务端为默认)

> **TinTin 服务端=一等内置 provider(2026-11-09 用户裁决: 不再借 OpenAI 兼容外皮)**:`providers/tintin.mjs`(源在 dsh-tintin-bundle/lib/openfilm/providers/,fetch-openfilm-runtime 每次 fetch 重拷+重挂 index.mjs OWN——npm install 会重置 openfilm 包)。连接判据=`TINTIN_SERVER_URL`(studio-runtime 从 server.url 注入,ready() 以此判,无密钥)。卡面模型=服务端真名:配音 IndexTTS(/indextts/tts,/voice/samples 选音色)、转写 Whisper(/whisper/transcribe 带词级时间戳)、音乐 MusicGen BGM(MCP create_music 同步直出)、音效 SFX(/audio/gen/sfx——**2026-11-09 服务端 500 KeyError path 待修**,REST/MCP 同源)、抠图 Matting(/matting→PNG 本体)、图片/视频 ComfyGen(MCP create_image/create_video 异步任务轮询)、图片搜索 /material/stock_search。verbs 接线由 providers-seed mergeTinTinProvider 完成(补未设置+把假 OpenAI 时代的 use 种子迁到 tintin——keys.openai 存在时不动人的真选择);OPENFILM_OPENAI_URL/OPENAI_API_KEY 注入同步退役。CDP 实测:卡面已连接+全模型名+假 GPT 名消失。

- `server.openfilmCompat` **默认开,仅显式 `false` 关闭**(2026-10-24 用户裁决:服务端的服务商 = 视频剪辑默认服务商;门控在 channel-table `compatUrl` 与 bundle `createOpenfilmSync` 两处同口径);隔离 Studio home 种 `use.asr/tts=openai` 并注入 `OPENFILM_OPENAI_URL` + 占位 key;人的真 openai key 存在时自动让位;
- 实证(2026-10-24):影片智能体补丁 `<channelHome>/tintin/film-agent.patch.yml` = provider `tintin-server`(openai-completions, `<server>/llm`)+ 模型 deepseek-v4-flash/pro,`provider`/`model` 默认路由已实测落盘;
- 服务端 `/v1/audio/transcriptions` 对齐(asr form 字段 + verbose_json words);`/v1/audio/speech` wav 对齐;
- 模型路由:对话不消耗 DeepSeek 官方 API(ACP 补丁走 tintin-server)。

## 9. 技能(原生 + 服务端,交互需求规范)

技能要求以本节为准:**服务端技能与本地技能全部集成**,两个表面都要完整呈现。

### 9.1 数据

- 名单:`openfilm:native:skills-list` = 随包分发的原生技能(`resources/skills/openfilm`)+ 服务端 `/skills`(实测**顶层 `skills`**,字段 id/name/description/instruction;2026-10-24 实测服务端共 7 个;2026-11-12 实测 15 个,行还带 version/executor/tags/machine_id/registered_by/created_at);每项带 `source: 'native' | 'server'` 供分组;
- **Studio 官方技能目录**(/api/skills): 项目的+个人的+官方的(视频复刻等) —— 在 Studio 页内 fetch(自带鉴权), 与本地/服务端清单合并;
- 正文:`openfilm:native:skills-texts` = 本地 SKILL.md + 服务端 `instruction` 补齐 → 技能引用的上下文注入带全文;
- 原生技能随包:`scripts/prepare-skills.mjs` 复制 → extraResources `skills/`;影片智能体启动时同步进 `film-agent-home/skills/openfilm/`;
- 安装:`openfilm:skills:install`(服务端技能 → 写 `film-agent-home/skills/<name>/SKILL.md`,智能体即可用);
- 更新(2026-11-12 对齐封面技能管理,详见 §16.35):安装时把服务端 `version` 记进技能目录账本 `tintin-server-skill.json`,清单比对账本与服务端版本(`update` 字段),前端「已安装」换「更新」并挂「有新版 vX」徽标;更新=重装覆盖,新会话生效;无账本的旧安装=未知版本,不误报。

### 9.2 交互表面

| 表面 | 要求 | 状态 |
|---|---|---|
| `@` 技能组(官方聊天) | 列出**全部**原生 + 服务端技能,可插入消息(正文注入带全文) | ✅(2026-10-24 在 chat 源树扩展 @ 菜单第三组;官方 `/` 菜单的技能组同源保留) |
| (旧)技能抽屉 | **已退役**(2026-10-24): 官方技能对话框 + `@` 技能组 + `/` 斜杠菜单三处已完整覆盖原生+服务端技能; 接口 `skills:install` 保留 | — |
| 官方「Skill 示例」画廊 | 官方示例(如视频复刻/长视频转短视频等),与技能列表是两个数据源,不混用 | 官方行为 |

> 口径:官方示例画廊 ≠ 技能清单。判断“技能是否齐全”以 `@` 技能组 / `/` 斜杠菜单 / 官方技能对话框为准(原生 1 + 服务端 7 = 8 个); 原技能抽屉已退役(见上表)。

## 10. 在线素材库(交互需求规范)

在线素材库是 TinTin 在官方聊天之上的自定义能力(上游无此概念),**交互要求以本节为准**。

### 10.1 入口

| 入口 | 行为 |
|---|---|
| 0.3 库面板素材侧栏的「在线素材」(「收藏」下面,2026-11-07 用户裁决) | 经页级桥 `window.tintinOnlineLibrary.mount(container)` 把在线素材 UI 嵌入面板内容区(切回导入/收藏/其它分类即卸载);旧浮层抽屉与 composer 注入按钮退役(`registerAssetsDrawer`/`requestLibraryDrawer` 随之退役,锚点改为 `tintinOnlineLibrary`) |

### 10.2 交互

| 交互 | 规格 | 状态 |
|---|---|---|
| 类型切换 | 视频 / 图片 / 音频三个 tab,服务端 `media_type` 过滤,切 tab 重置分页 | ✅ |
| 搜索 | 300ms 防抖,服务端 `search`,与 tab 组合 | ✅ |
| 分页 | 24 条/页;滚动到底(距底 ≤120px)自动续一页,首屏不满屏自动续填;「加载更多」按钮保留为兜底,无更多时隐藏(2026-11-09 用户要求无限滚动) | ✅ |
| 缩略图 | 视频/图片行显示 `/material/thumbnail`;音频无缩略图用 ♪ | ✅ |
| 空态/错误 | 空结果与加载失败显式文案(不静默) | ✅ |
| 预览 | 点击名称/缩略图 → 模态预览(视频/音频播放器、图片大图),关闭返回 | ✅ |
| 音频试听 | 行内 ▶/■ 同键切换,单实例(起播停他行),自然结束复位;卸载即停止 | ✅ |
| 下载到项目 | 行按钮:落 `<影片>/assets/download/` → 库面板「导入」可见 → 拖时间线 / `@` 引用 | ✅ |
| 下载到电脑 | 右键菜单:落系统下载目录(`app.getPath('downloads')`) | ✅ |
| 下载进度 | 列表底部不定长进度条 + 「正在下载到项目…」状态;完成后显示落盘路径/失败原因 | ✅ |
| 离开 | 切侧栏其它项(导入/收藏/其它分类)即卸载;浮层时代的遮罩/×/Esc/页脚关闭随嵌入模式退役 | ✅ |
| 拖拽出面板 | 不提供(以「下载」按钮替代,避免跨视图拖拽的层级问题) | 不适用 |

### 10.3 数据与 IPC

- 列表:`openfilm:library:list`(主进程代理 `GET /material/list?page&size&media_type&search`,实测返回**顶层 `items`**,无 CORS);响应附带 `serverUrl` 供缩略图/预览 URL 拼接(`/material/thumbnail|serve?material_id=`);
- 下载:`openfilm:library:download { project, materialId, filename, target: 'project'|'downloads' }`(project→影片 assets/download;downloads→系统下载目录),返回 `{ok, rel|path}`;**项目路径缺失时主进程自行从 `openfilm-studio/studio.json` 的最近项目解析**(2026-10-24 报障:页面侧 openfilm:currentProject 偶发为空导致下载无反应);每次下载的结果(成功文件路径/失败原因)写统一日志(事件 `library-download`),行按钮有「下载中…」状态;
- 素材引用闭环:下载到项目 → 左侧面板 → 时间线 / `@` 引用(官方交互);左侧面板的刷新由 Studio 自身的列表拉取决定(外部写入的文件需面板刷新或重开影片才出现)。

## 11.1 选择产品(2026-10-24 用户要求: 仿视频流程移植)

| 交互 | 规格 |
|---|---|
| 入口 | composer 底部行「📦 产品」按钮(角色选择器旁) |
| 面板 | 搜索(品类/品牌/型号)+ 产品列表(名称/品类/货号), 点选即注入; **面板形态(2026-11-09 用户裁决)=素材式嵌入会话区**: 打开时占聊天列的会话区域(列左缘/列宽/列顶, 底部留 128px 给 composer), 不浮在 Studio 画布上; 列不在时回屏幕左侧兜底 |
| 注入 | 产品资料结构化文本(品牌·型号·品类·货号 + 性能参数 + 核心卖点逐条 + 备注/关键词)写进官方 composer 输入框; **不含条码/仓库等仓储字段**。2026-11-24 修「注入总落在最前方」: 弃用合成 beforeinput/零宽热身, 改经 `data-lexical-editor` 的 `__lexicalEditor` 调 Lexical `editor.update` 插入; 面板打开前(cursor 未失焦时)由 `selectionchange` 捕获并 clone 选区, 注入时 `$setSelection` 还原到原光标, 无选区则 `selectEnd()`, 前后补段落分隔避免与用户原句粘连 |
| 数据 | 主进程代理 GET /api/product-library/search?q&limit 与 /items/{id}(实测顶层 items/item) |
| @ 引用(2026-11-09 用户裁决「做」): 输入 @ 检索产品(「产品」组, 五语言组名), 点选/回车插入 product pill(图标 Package); 发送时 pill(服务端 id)经桥 products.texts 取 productContextOf 同源上下文块追加进消息。vendored 补丁面: prompt-text(kind/prefix/activatedProductIds)+PromptPill 图标+app-bridge products 可选面+App.tsx(状态/菜单组/pill/发送追加)+index.ts 导出+i18n 五语言 mention.groupProducts |
| 技能库弹窗背景(2026-11-09 报障「技能库窗口半透明」): 恢复的 SkillsDialog/SkillsLibrary 用 `var(--app-content-bg)`, 该变量在 0.3 树只有使用无定义(0.2.7 时代由官方桌面宿主 CSS 提供, 壳页没有)→面板透明可见底下视频; 修=回退 `var(--app-content-bg,var(--bg-panel))`, CDP 实测 `rgb(24,24,24)` 不透明(弹窗体+粘性头部两处) |
| 侧栏收起双修(2026-11-09 报障「收起后图标后残字+空隙过一会才消失」): 宿主收起=class/宽度过渡，childList 观察不到且 React 重渲染孤儿化 RO——CDP 采样实证收起后 2.5s 零触发(标题 0/6 隐藏、stage 钉过渡中间值 119 露 63px 空隙)。修=四路幂等触发(class/style 属性观察+width 过渡结束+800ms 值守卫+RO 根替换重挂 watchRail)，实测 173ms 内 6/6 标题隐藏+stage 紧贴 rail 零空隙 |
| 自定义服务说明结构化列表(2026-11-09 用户裁决「更美观的列表显示」):CustomServices.tsx 的 note 渲染从 whitespace-pre-line 整块改为 ServiceNote 结构化行——`name: spec` 行=一行一条(名称左/等宽 spec 右/BROKEN 行名称走 --warn 警色), 散文行留段首; note 文本本身不动(智能体仍整读)。CDP 实测:行渲染+假 blob 消失+sfx 警色 rgb(240,176,60) |


## 11. 角色智能体名册(2026-10-24 实现; **2026-10-25 退役**, 见下; **2026-10-30 以「TinTin智能体」形态部分恢复**)

> **退役(2026-10-25 用户裁决)**: 角色是**服务端定义的智能体资产**, 客户端不使用服务端定义的智能体 —— 移除 composer 的角色选择器、本地预设装配与 `system-prompt` 人设补丁; 智能体以 acp bundle 默认人设运行, 专业分工由服务端能力(MCP 工具)承载。`film-agent.patch.yml` 单文件(模型路由+MCP 会话声明)。

> **部分恢复(2026-10-30 用户裁决, 当日两改: 先「视频生成」后定稿「TinTin智能体」)**: 官方 agent 菜单名册(ModelPopover, 非注入式角色选择器)新增 `tintin-agent`「**TinTin智能体**」行并**置首** —— 名册首个 ready 行即默认, 默认角色=TinTin智能体; deepseek(编导)行保留可手选。与 10-25 退役的区别: 角色归**桌面端所有**(非服务端智能体资产), 证据类=用户裁决。实现:
> - `film-tintin-agent.patch.yml`(按角色分文件): 模型路由同编导 —— 底层仍 deepseek-v4-flash, 但**显示名=「TinTin智能体」**, 选择器按钮与模型行因此显示角色名; 叠 `system-prompt` personaPrefix 人设: **调度服务端子智能体** —— 视频生成(create_video)/图片生成(create_image, t2i+cover)/音乐生成(create_music)/音频生成(create_audio kind=sfx)/口播生成(create_audio kind=tts, sample_id 音色)/数字人(create_digital_human, image+lipsync), 异步经 task_status_unified 轮询, 产物 curl 下载进项目 `assets/tintin/`(vid-/img-/bgm-/sfx-/vo- 命名)并在回复里报告路径; 生成无关请求引导切编导;
> - `FilmAgentManager` 按 `角色:项目` 分键会话, 项目记最近角色; 角色切换=人设不同=重建会话; home 分目录(`film-agent-home`/`film-tintin-agent-home`); `probe` 按角色起临时会话取选项;
> - 聊天端: `tintin-resources/src/agent-definitions.mjs` 登记 `tintin-agent`(持久化选择合法); 选择器持久键升 `openfilm.local-agents.v3`(一次性重置旧默认, 用户可再选并记住); `optionLabel`/`agentModelSummary`/`rowChoices` 拍平 ACP 会话上报的 **provider 分组嵌套**模型选项(修根因: 显示名在嵌套层, 此前永远落空 → 按钮显示裸模型 id `deepseek-v4-flash`); `tintin-agent` 图标=lucide Bot, Studio 设置页未知 id 走字母方块兜底(原生已有);
> - 服务端工具箱实证(2026-10-30 /mcp tools/list, **现为 7 工具**): create_video(comfygen t2v, 1~10s, 1080p 单卡独占)/create_image(t2i+cover)/create_music(MusicGen 同步)/create_audio(sfx|tts 同步)/create_digital_human(image|lipsync, base64)/task_status_unified/server_health; 影片会话经 mcpServers 声明已挂(2026-10-25 起)。

> **观察期禁用(2026-11-01 用户裁决)**: TinTin智能体定位定稿=**服务端编排智能体**(编排在服务端, 客户端只做会话持续与渲染); 服务端该功能处于观察期 —— 名册行加 `disabled`(「服务端智能体观察期,暂不可用」, 菜单置灰不可点), **deepseek 行置首=默认**(退回客户端 dsh 智能体形态)。代码分支全部保留(`film-acp.ts` 人设/补丁/home 分键不动), 恢复=去掉 `disabled` 一行。禁用语义落在共享 chat 层(`RosterAgent.disabled`; `currentAgent` 跳过禁用行; `ensureOptions` 探测排除禁用行, 堵住开菜单即拉起禁用会话的旁路; `load()` 把存量 picked=tintin-agent 回落 deepseek)。封面同批同款。全链路总览见 [tintin-agent-pipeline.md](tintin-agent-pipeline.md)。

- 角色 = TinTin 角色预设(`dsh-tintin-bundle/presets/`:tintin-assistant 总助手、tintin-director 编导、tintin-producer 制作、tintin-qc 质检、tintin-librarian 素材库),与主应用同源(每角色的 `preset.yml` 元数据 + `agent.cordis.yml` 组合,persona 前缀即角色人设);
- 影片智能体按角色生成**分角色补丁**(`<channelHome>/tintin/film-agent-<role>.patch.yml`):模型路由 + **persona 前缀替换**(读取角色预设的 persona 块,原样进补丁,与主应用文本一致);无角色时用默认补丁;
- 选择器:shell 页 composer 工具条内的「角色」下拉(官方同款样式, 注入式挂载)(`tintin-role.ts`,持久化 `tintin.role`)→ `window.__tintinRole` → studio-preload 的 `localAgents.start` 随 meta 送达 → 主进程 `begin(project, { tintinRole })`;(选择器位于聊天列 composer 正上方, 2026-10-24 用户裁决)
- 角色变化 = 人设不同 → `ensure` 重建会话(旧子进程 stop,新角色补丁拉起);
- 上游依据:`packages/acp/acp/src/index.ts` 明示 ACP 不组预设、部署方经配置加入(本实现以部署补丁承载,不改子模块);role 切换的 UI = TinTin 自有选择器(官方 composer 的 configOptions 仍为模型选择,不变)。

## 12. 移植文件清单(锚点)

### 12.1 过渡版功能 → 官方形态映射(验收口径)

| 过渡版功能 | 官方形态实现 | 移植点 |
|---|---|---|
| 自绘聊天列(会话/审批/提问/工具卡) | 官方 chat 源树编译进 shell 页(mountChat),经 `window.openfilmDesktop` 桥通信 | `openfilm-shell/main.tsx`、chat 源树(官方 pin) |
| 宿主契约桥面 | 官方 `apps/desktop/shell/bridge.ts` 逐字移植;**单宿主**(preload 不暴露迷你 host) | `openfilm-shell/bridge.ts`、`studio-preload.ts` |
| 选中/时间/引用注入 | Studio ProjectView → `host.onSelection/onRefer` → 官方聊天 @ 菜单与 pill | `bridge.ts`(官方 ProjectView) |
| 项目素材位 | Studio 左侧媒体面板(panel 不挂 assets/setAssetsOpen) | `bridge.ts` panel |
| 在线素材库 | shell 页内抽屉(主进程代理 `/material/*`);下载落 `assets/download` | `tintin-library.ts`、main-hook `openfilm:library:*` |
| 技能(原生+服务端合并) | `app.skills` 名单合并 + 正文注入(`/skills` 的 instruction) | main-hook `openfilm:native:skills-*` |
| 原生技能随包分发 | `resources/skills/openfilm` → 影片智能体 home 同步 | `scripts/prepare-skills.mjs`、`film-acp.ts` |
| 影片历史持久化 | `.film/chat.json` + `.film/logs/*.jsonl` | `film-chat.ts`、`desktop:chat:*` |
| 角色(编导/制作) | ACP 预设名册(部署配置,不改子模块) | `film-agent.patch.yml`(进行中) |

### 12.2 文件清单

| 层 | 文件 |
|---|---|
| shell 页构建 | `dsh-tintin-bundle/openfilm-shell/{main.tsx,bridge.ts,tintin-library.ts,boot.ts,index.html,shell.css,vite.config.ts,build.mjs}` + vendor 两树(`tintin-resources/openfilm-shell-src/{openfilm,chat,shared}`,官方 pin) |
| 通道主进程 | `dsh-plugin-desktop-tintin/src/tintin/{film-acp.ts,film-chat.ts,studio-preload.ts,main-hook.ts}` |
| 契约 | `dsh-plugin-desktop-tintin/src/openfilm-view-contract.ts`(三通道镜像) |
| 客户端视图 | `dsh-tintin-client-ui/client.js`(mountOpenFilm + 抽屉/日志条/接管) |
| 宿主桥插件 | `dsh-tintin-bundle/lib/openfilm/*`(studio-runtime 对账、providers-seed、libs-sync) |
| 官方运行时 | `dsh-plugin-desktop-tintin/tintin-resources/openfilm`(0.2.7,editor dist 由 shell 构建覆盖;**覆盖后自验 shell 标记**[build.mjs 2026-10-26],`verify-tintin-resources.mjs` 同步内容闸门——防 fetch:openfilm/热调把官方原版 dist 静默带进包) |

## 13. 生命周期与自愈

- **接管**:快轮询 → 命中接管;未命中清陈旧 run.json → `startStudio` 全新拉起(附着前**指纹对账**:editor dist 摘要 + 版本);
- **净场**:`will-quit` + `process 'exit'`(failLoud 崩溃路径)同步收场;开机对账按可执行路径甄别清理 openfilm node 孤儿(不碰其它 node);
- **退出整树收割(2026-11-12 用户裁决「退出的时候应该退出」)**:净场从「单 pid SIGTERM」升级为 **`taskkill /PID x /T /F` 整树**——实机实证:单 pid 杀法留下服务端再生子进程与服务端拉起的剪映存活成孤儿,工作目录钉死构建目录 → `releases/*-dir` 旧目录删不掉、过时版本驻留。配套:**共享收割器** `dsh-tintin-shared/lib/external-child-reaper.js`(registerExternalChild/reapExternalChildren/installReapOnQuit,will-quit+process exit 双钩,主进程内单例)——photocraft GUI(detached spawn,cover lib/photocraft.js)登记入册随退出收割;剪映不进收割器(可能是用户自装实例,误杀风险>收益),由服务端整树收割覆盖。开机对账(路径甄别 openfilm node)保留管崩溃残留;正常退出路径由收割器与整树净场覆盖;
- **轮次自愈(2026-10-26)**:film-acp 看门狗 —— prompt/工具调用 **5 分钟无任何语义事件**即判定挂死:失败回执 + 终结智能体(会话已持久,下次 start 以 resume 续上);等待用户审批/提问期间挂起计时(等人是合法状态);智能体进程退出 → 在途轮次立即错误收尾;**回执按轮重置**(trackTurn 清上一轮 done/events,条目按项目复用)。背景:ACP 长请求无超时,实测轮次在第 13 步的模型/工具调用上无限等待(16:32 包,12 步后冻结,「已发送、无下文」)。
- **事件直发本体(2026-10-26)**:`local-event` 通道载荷必须是 LocalAgentEvent 本体(`{key,kind,…}`)—— 曾发 `{project,event}` 包装壳,页面读 `event.kind` 恒 undefined,**所有 sessionUpdate 被静默丢弃**(实锤:项目 `.film/chat.json` 20 个轮次 items 全空、「没有进度与结果」;轮次状态只能靠 prompt IPC 的 Promise 翻转)。bridge.ts 对 localAgents 是原样透传,不拆包。
- **dsh 固化全模式(2026-10-26)**:目录构建收尾统一用已验证构建覆盖打包副本(`package-dir.mjs` → resources/dsh-cli-lib → win-unpacked)—— 原覆盖只挂在 local 收尾,full/unpack 曾直发未固化副本(§16 挂死缺陷)。**2026-12-11 起停用**:上游 v2.0.24-next 把应用整体封进 app.asar,afterPack 逐字节校验封印载荷,产物内不再有可覆盖的 `app/node_modules/@deepseek-ai/dsh/lib`;且 `resources/dsh-cli-lib` 是 0.2.2-rc.1 的构建,不能盖到 rc.5 上。`scripts/pin-tintin-dsh.mjs` 与 `scripts/package-tintin-local.mjs` 的收尾覆盖已移除。§16 的挂死在 rc.5 打包副本上是否复现**待实机重测**;复现则改为在载荷封印前介入,重做机制。
- **观测**:页面启动错误浮层(含行号)、底部日志条、统一 `diagnosticLog`(`%APPDATA%\TinTin\logs\dsh-*.log` + host 分册)。

## 14. 服务端契约(实测摘要)

| 端点 | 形状 |
|---|---|
| `/material/list?page&size&media_type&search` | `{items:[{id,filename,size,media_type,…}]}`(**顶层 items**) |
| `/material/serve?material_id=` | 二进制流 |
| `/material/thumbnail?material_id=` | 图片 |
| `/skills` | `{ok:true,skills:[{id,name,description,instruction,executor,api,tags,machine_id,version,registered_by,created_at}]}`(**顶层 skills**;2026-11-12 实测补全字段) |
| `/v1/audio/transcriptions` | multipart(file/model/language/response_format=verbose_json)→ words[]+duration |
| `/v1/audio/speech` | `{model,input,voice,response_format=wav}` → wav |
| `/llm/models`、`/llm/chat/completions` | OpenAI 兼容 |

## 15. 验收与门禁

- 逐条状态:[验收追踪表](tintin-openfilm-alignment-acceptance.md);
- 锚点:`check:tintin`(scripts/tintin-anchors.json)登记本文与承重代码锚点;变体门禁、typecheck、film-acp 单测同链;
- **文档同步门禁**(2026-10-24 用户裁决):视频剪辑运行时范围(openfilm-shell/、tintin/src/tintin/、client-ui/client.js)有改动而本文与验收表均未触碰 → `check:tintin` 失败(应急豁免 `TINTIN_DOC_SYNC=off`);构建产物(dist.stock/、package-lock.json、node_modules/)不计;
- 运行时行为改动:**先出包自测该项,通过才提交**;任何失败路径必须可观测(页面浮层/日志条/统一日志)。

## 16. 调用链全解(编排决策与执行的完整时序, 每阶段标注实现者)

### 16.1 参与者清单(谁实现了什么)

| 参与者 | 实现位置 | 职责 |
|---|---|---|
| 消息入口(官方聊天 UI) | `chat/src`(官方聊天, TinTin 编译树) | 收集文本/`@`引用/产品/附件, 发起轮次 |
| 智能体进程(编排执行器) | `dsh --profile acp`(film-agent-home), 由 `main-hook` 拉起 | 组装上下文、调模型、执行工具、循环直至完成 |
| 编排大模型(决策者) | TinTin 服务端 `/llm`(deepseek-v4-flash/pro) | 每轮推理: 输出"调哪个工具+参数"或最终回复; 从不直接发网络请求 |
| MCP client | harness 的 McpClient 插件(智能体进程内) | 维护与 MCP server 的连接; 上报工具清单; 执行 MCP 工具调用 |
| 本地 MCP 桥(规划 §16.4) | TinTin bundle 随包进程(stdio MCP server) | 拉 `/agent/registry` → 39 能力映射为 MCP 工具; 按注册表 api 字段执行 HTTP |
| 本地工具面 | harness 工具插件(bash/fs/web…)+ openfilm CLI + 媒体工具链 | 本地执行: 文件读写、影片渲染、媒体处理 |
| 服务端能力层 | TinTin 服务端(`/v1`、`/material`、`/tasks/*`、`/agent/registry`) | 提供媒体生成/素材/换物等能力端点(确定性代码调用) |
| 轮次留档(TurnLog) | 聊天日志面 + 会话存储(官方 ACP 会话系统) | 每轮的模型请求/响应/工具调用记录(取证入口) |

### 16.2 一轮会话的完整时序(六阶段)

**阶段 0 — 会话建立**(实现: `main-hook` film-acp + `studio-preload` localAgents + 官方聊天会话流程):
`main-hook` 写角色补丁(`film-agent-<role>.patch.yml`: `llm` 行=模型路由, `acp` 行=provider/model, `system-prompt` 行=角色人设)并拉起 `dsh --profile acp`; 会话 id 走 ACP resume 续聊。

**阶段 1 — 消息组装**(实现: 官方 PromptEditor + 我们的 library/products 桥 + 官方会话流程):
`@`引用展开为文件路径清单; 产品注入为结构化资料文本(粘贴事件进 Lexical); 附件入消息。产物 = 一条带上下文的消息。

**阶段 2 — 上下文与工具清单组装**(实现: acp bundle 的智能体循环):
系统提示词(personaPrefix=角色人设) + 技能手册 + 会话历史 + **工具清单**(本地工具 + MCP 桥映射的服务端能力[接线后])。工具清单 = 模型的能力视野 —— 不在清单里的能力模型永远无法编排。

**阶段 3 — 模型推理**(实现: `dsh-llm` 插件 → openai-completions → `POST {server}/llm/chat/completions`):
返回两种之一: `tool_calls`(决策: 调哪个工具+参数)或纯文本回复(结束)。**推理发生在服务端** —— 这就是"模型走服务端"的落点。

**阶段 4 — 工具执行**(实现: 智能体进程的执行器):
- MCP 工具: McpClient → stdio → 本地桥 → HTTP → 服务端能力端点(桥按注册表 api 字段确定性调用);
- 本地工具: harness 工具插件 + openfilm CLI + 媒体工具链直接执行(渲染/文件/换物流水线)。

**阶段 5 — 结果回填与循环**(实现: acp bundle 智能体循环):
工具结果以 `role:tool` 回填消息流 → 回到阶段 3 再推理。**N 次工具调用 = N+1 次模型推理**(编排的成本载体, flash/pro 档位差异的来源)。循环直至模型给出纯文本回复。

**阶段 6 — 轮次收尾与留档**(实现: 官方聊天轮次收尾 + TurnLog + 统一日志):
回复渲染给用户; TurnLog 记录本轮的模型请求/响应/工具调用(取证入口); 会话由官方 ACP 会话系统持久化(重进视频剪辑可续)。

### 16.3 分层职责总结(维护边界)

| 层 | 维护方 | 内容 |
|---|---|---|
| 客户端 TinTin | 本仓库 | `main-hook`(进程/补丁)、`studio-preload`(原生面)、MCP 桥、聊天编译树组合 |
| 服务端 | 服务端团队 | `/llm` 推理、`/v1` 媒体、`/material` 素材、`/tasks/*` 能力任务、`/agent/registry` 注册表 |
| 官方上游 | pinned harness | 智能体循环、工具插件、聊天 UI、ACP 协议(只组合, 不修改) |

### 16.4 本地 MCP 桥(2026-10-25 实现, 桥本体已完成并实测)

**桥本体**(`tintin-resources/mcp/registry-bridge.mjs`, stdio MCP server)——已实现并独立实测通过:

- 启动拉取 `/agent/registry`(实测 v1.1, 39 能力), 60s 刷新;
- `tools/list`: 每能力映射为 MCP 工具(name=id, description=名称+描述, inputSchema 由 input_schema 推导, 带 `?` 字段可省);
- `tools/call`: 按注册表 `method+path` 执行(POST=JSON body, GET=query), 长任务超时 300s, 结果以 text content 返回;
- 独立实测: initialize ✓ → tools/list(39 工具) ✓ → tools/call(material_list 实调 HTTP 200 返回真实数据) ✓。

**接线(待实施)——两条候选机制, 勘误后的准确结论**:

1. ~~profile 级 acp 行加 mcpServers~~: acp Config 无此字段(index.ts:75-90, 仅 provider/model/sessionListPageSize/stream), 不可行;
2. ~~profile 级 McpClient 行~~: 工具注册在挂载作用域的 ctx.tools(mcp-client index.ts:150), acp 特意挂 agent 作用域 —— 根级挂载是否可达 agent 工具面未经验证, 风险未消;
3. **官方正路: ACP `session/new` 的 `mcpServers` 参数**(acp/src/index.ts:213; stdio 需绝对路径 command, mcp.ts:45) —— 由会话发起方(runner 层)传入; 官方聊天已有每智能体 MCP 设置面(i18n `mcpHidden` 即此), 下一步: 在 dsh 影片智能体的设置中声明本地桥(node + `<resources>/openfilm/mcp/registry-bridge.mjs` + 服务端 URL 参数)。

**验证标准(与用户对齐)**: 智能体轮次的 TurnLog 出现 39 能力工具; 会话中触发一个服务端能力 → 服务端任务库出现对应任务(用户的服务端日志取证法)。

**接线完成(2026-10-25)**: 服务端 MCP server 已上线(streamable-http, `tintin-agent-server` v1.1, 40 工具, 客户端四项实测通过)——本地桥退场(单一事实源回归服务端)。客户端接线: `film-acp` 在 `session/new`/`resume` 参数声明 `mcpServers: [{name: "tintin-server", type: "http", url: "<server>/mcp"}]`(官方 ACP 语义, acp 插件翻译为 DSH MCP client)。验证标准不变: TurnLog 出现注册表工具 + 服务端任务库出现智能体触发的任务。

**可观测性(2026-10-25 补)**: 影片智能体子进程的 stderr 实时进管理器日志, 管理器日志全部落统一日志管道(source=film-acp) —— 失败轮次不再无记录。

**"Internal error/仍在处理"的最终定位(2026-10-25 原始 ACP 探针对照实验)**: 

- 同为 0.2.1-rc.2, **工作区构建的 dsh(apps/cli/lib/bin.js) 4 秒完成完整轮次**(模型经 /llm 回复 ✓), **打包副本的 dsh(resources/app/node_modules/@deepseek-ai/dsh) 在 session/prompt 后、发出任何模型请求之前挂死**(本地捕获服务器零请求; 有/无 MCP 声明、空/真实项目目录均复现) —— 缺陷在**打包副本的 dsh 构建**, 与补丁/MCP/服务端无关;
- 服务端侧已排除: /llm(流式+非流式+任意 key)✓、/mcp(握手+40 工具+健康调用)✓、补丁文件内容与落点 ✓;
- 修复方向(待实施): 影片智能体的 dsh 换用已验证可用的工作区构建(随包分发或路径解析), 或升级 dshmarket 至无此缺陷的版本;
- 附带发现: 影片智能体子进程在失败轮次后**不退出**(僵尸累积, 各占 ~130MB); `.codebuddy\logs` 是本机 CodeBuddy CLI 的日志目录(与本项目无关, 勿混读)。
- **终极根因(2026-10-25 日志实证)**: 打包版 dsh(dshmarket 构建)的模型解析栈是 **CodeBuddy 产品体系** —— AgentModelResolver 从 `https://copilot.tencent.com/v3/config` 拉云端模型目录(34 模型), **无视补丁里的 llm-pi-ai providers**; MCP 声明同样未生效(子进程内 `allServers=[]`)。其配置面 = `C:\Users\Administrator\.codebuddy\models.json`(日志明示 userConfigPath)与 home 的 `llm-pi-ai:` settings 段。
- **修复方向(待实施)**: 将 tintin-server provider 与 deepseek 模型写入 dshmarket 构建读取的配置面(models.json / llm-pi-ai settings 段), 使打包版 dsh 的模型与能力经服务端; 或升级 dshmarket 至与补丁语义一致的版本。验证标准不变: 子进程日志出现 tintin-server 路由 + 服务端 /llm 命中。
- **pi-ai 版本排除(2026-10-25 隔离探针)**: 打包树 pi-ai 降至 1.1.0(与工作区一致)仍复现挂起 —— pi-ai 版本不是根因; 最终定位: **打包副本 dsh 的 session/prompt 在发出任何模型请求前挂起**(原始 ACP 探针 + 捕获服务器零请求, 隔离 home 下稳定复现), 而工作区构建 4 秒完成同流程。**修复: 影片智能体的 dsh 改用工作区构建(apps/cli/lib), 打包时随包分发**; 附带补齐失败子进程回收。
- **实施清单(2026-10-25 定稿, 下会话第一项)**: ①把已验证的工作区 dsh 构建提交为 `tintin-resources/dsh-cli/lib/`(源: deepseek-harness/apps/cli/lib, 实测 4 秒完整轮次); ②TinTin 打包脚本在 app 树组装后用该副本覆盖 `resources/app/node_modules/@deepseek-ai/dsh/lib`(其依赖即 app 树自带的 @deepseek-ai/*, 解析无虞); ③film-acp 不改(解析逻辑不变); ④验证: 原始 ACP 探针对新建包跑 initialize→session/new(含 mcpServers)→prompt, 4 秒内回复即闭环; ⑤回归: e2e(TINTIN_E2E=1)+ 打包标记检查。
- **A/B/C 对照结果(2026-10-26 可靠仪器=官方 SDK e2e)**: 工作区 dsh ✓ 4s、打包版 dsh ✓ 3.4s、真实条件(真实 cwd/home/打包版 dsh) ✓ 3.9s —— **智能体链路全部功能正常**; 手写原始探针为坏仪器(任何配置从未成功), 其结论全部作废。剩余疑点仅在聊天 UI 层到管理器的路径(用户会话卡在 UI 层)。诊断覆盖: TINTIN_DSH_BIN 可指定被测 dsh。

## 16.5 封面会话复用(2026-10-28, 需求文档 docs/cover-generation-requirements.md §十一)

openfilm-shell 构建新增**第二入口** `cover-chat.html`(vite rollupOptions.input 双入口): 官方聊天组件(App.tsx 树)不带 Studio 单独成页, 伺服于 bundle 路由 `/tintin/cover/chat`, 由封面编辑器(dsh-tintin-cover-plugin)右栏 iframe 承载(KeepAlive)。构建产物随既有 overlay 进入 vendored openfilm 包 editor dist(打包链 prepare:openfilm-shell 不变)。

- 页面桥 `cover-chat-bridge.ts`: 实现 `window.openfilmDesktop` 的聊天子集(agents 名册单行 deepseek / localAgents 会话协议 / chat 记录 / skills / hello), 后端是 bundle `/tintin/cover/api/acp/*` 路由族(cover-acp-bridge.js: dsh --profile acp 子进程, 与 FilmAgentManager 同构; 权限/表单提问路由给聊天卡; SSE 事件流带 Last-Event-ID 重放);
- 编辑器 ↔ 会话: postMessage 推实时上下文(tintin-cover:context, 模板+图层取值), prompt 注入 `<cover_context>`; 图层 @ 引用 = App.tsx mentionProviders 新增图层组(app-bridge 新可选 `coverLayers()`, 影片场景恒 undefined 不受影响), pill 走 StudioRef layer 形状序列化;
- 图层状态对流: `cover.props.json`(cover 工作目录), 编辑器 600ms 防抖写(origin=editor)/2s 轮询读(origin=agent 才套用), agent 经 fs 工具改字即画布刷新;
- 信任: 浏览器请求走 isTrustedRequest(loopback+Origin); agent 子进程凭会话令牌头 `x-tintin-cover-agent`(令牌只进 agent 环境)调用编辑器 API(生图/导出);
- chat.css 作用域根 `.of-chat` 由 cover-chat.html 两块宿主(#root/#of-chat-layer)承担, 主题恒深色。

**双入口回退(2026-10-28 用户裁决:源码共享,构建隔离)**: 惰性 Proxy 等修复虽让双入口构建双页探针全绿, 但构建层耦合这一类问题(chunk 重排/产物互相覆盖/依赖漂移)只有物理隔离能根除, 且封面专属页面桥按铁律应住封面插件自己的包。终态: 影片 shell 恢复**单入口**(官方架构, Studio+聊天同页, 从此不碰); 封面会话页迁往 `dsh-tintin-cover-plugin/chat-shell/`(独立 npm 工位, 同 chat 源树别名/scoped css 复刻, vite `base:'/tintin/cover/chat/'`), 产物经 stage.mjs 进 extraResources, 由 bundle 路由 `/tintin/cover/chat` 伺服。本节其余修复(lazy app-bridge/图层 provider 展开/coverLayers 兜底)为源码级, 两构建共用仍有效。

**双入口回归与修复(2026-10-28 无头浏览器实证, 存档)**: 分块后聊天树成为两入口的共享 chunk, `app-bridge.ts` 的 `export const app = window.openfilmDesktop` 在**模块求值时捕获**, 而共享 chunk 先于 shell bridge(在主 chunk 体内)执行 → `app` 恒 undefined → **影片会话框消失**(mountChat 崩)。修复: `app` 改惰性 Proxy(每次属性访问读 window, 函数绑定 this)——官方 preload 先行场景同样成立。同批修复: App.tsx 图层 provider 需展开进 providers 数组(整组数组会成为无 `items` 的 provider, 渲染即崩); App.tsx `coverLayers` 调用兜 `?? []`(影片桥无此方法)。验证: Playwright(headless shell) 同 dist 双页探针——影片页会话栏/输入框/starters 全挂载零 pageerror, 封面页 @ 菜单出「图层」组(编辑器 postMessage 实时图层), 编辑器图层行 @ 按钮 → 聊天输入框引用 pill。

**加载卡死排障(2026-10-28 下午, 用户实报会话列空转)**: 修复版构建后页面零错误(统一日志 studio-renderer 管道全天仅 13:42 旧构建的 `app undefined` 两条), 会话列停在 Loader——排障发现 **`window.tintinFilmDir` 从未有任何赋值点**(bridge.ts/tintin-library.ts 只读不写, preload 只暴露在 openfilmNative 下) → bridge 的 follow() 永远提前返回, 项目解析只剩 Studio 事件流一条路。修复: studio-preload `contextBridge.exposeInMainWorld('tintinFilmDir', …)` 直挂同名键, follow() 按目录匹配 Studio 项目复活(独立于 Studio 内部事件的第二条项目解析路)。has-shell 探测同步加深(chatChildren/chatTextHead/helloProject/bootError, 日志条直接可见), shell 就绪但聊天列空(加载卡死)沿变化打 `chat-column-stuck` warn 进统一日志。

## 16.6 技能弹窗服务端技能的详情入口与删除(2026-10-31, 用户报障「详情按钮为什么没有, 还有删除按钮」)

SkillsLibrary(Studio 示例弹窗)的服务端 tab 此前形态: 卡片**整卡可点**进 ServerDetail 详情页(1031 批), 已安装行只读无出口——用户预期是显式按钮。本批三处补齐:

- **显式详情按钮**: 服务端卡片(已安装态)与「已安装」视图的服务端行都加「详情」按钮, 与整卡点击同一条 `setServerOpened` 通路(入口冗余, 不改既有交互);
- **删除按钮**: 已安装态卡片/行/详情页加「删除」, 走新 IPC 通道 `openfilm:skills:remove`(main-hook: 只删 `film-agent-home/skills/<净化名>` 安装副本, 与 install 同款字符净化防穿越, 不触服务端注册表; 删后广播 `openfilm:skills-changed` 供聊天清单自动刷新); UI 侧 ConfirmDialog 二次确认(独立文案: 只删本机副本、新会话不再携带、可重装), 删后该技能在服务端 tab 回到未安装态(可再安装);
- **i18n**: `serverRemove/serverRemoveTitle/serverRemoveHint` 五语言(zh-CN/en/ja/ko/es)。

设计语义(相对 1030 批注释的变更): 服务端技能的「卸载」不再视为纯服务端事务——本机安装副本的生命周期归弹窗管(装/删对称), 服务端注册表的增删仍不在此弹窗范围。

## 16.7 浏览器域：达人库移除(2026-11-04, 用户裁决「删除达人库」)

浏览器页(`build/tintin-browser.html`)功能扩展行的「达人库」入口按用户裁决整体移除:

- **UI**: 功能扩展行删 `creators` 项; `#view-creators` 视图(达人库 tab + 新增达人 + 页内素材采集副视图)整段删除; `#view-collect` 的「到达人库发起采集」跳转按钮随迁删除(目标视图不存在);
- **页面脚本**: 达人库逻辑(crSwitch/crLoad/crRenderCreators/crAdd/采集进度订阅)删除; 素材采集清单保留为独立查看面——`clLoad/clRender` 瘦身为只读 `creators:getCollected`(不再引用已删的 crTab 双列表); 仅服务于达人采集进度的 `alLogLine` 一并删除(零调用方);
- **preload**(`browser-page-preload.ts`): 只保留 `creatorsGetCollected`(素材采集清单唯一数据源), `creators:*` 其余四通道与 `onCreatorsProgress` 暴露点删除; 壳侧 `creators-store.ts` 与五通道 IPC 原样保留(锚点不要求动, `appendCollected` 现无 UI 写入方——清单成为既有记录的存档视图);
- 验证: 页面脚本 `node --check` + jsdom 装载冒烟(无桥启动零异常、功能扩展行五项、素材采集切换与视图元素齐全) + `check:tintin` 绿。

## 16.8 浏览器域：使用性限制清除批(2026-11-04, 用户裁决「限制删除；登录态与下载链路保留；平台退化为正常收藏」)

限制盘点(同日审计)分层 A-E 共 11 项, 本批清除使用面四项, **下载扩展/登录态/下载链路机制一件未动**(分区 jar/cookie 导出/嗅探/B站与抖音下载助手/media-downloader 全保留):

- **地址栏直达(A1)**: `tintin-browser-page:action` 的 `go`/`home` 不再要求「先有活跃平台视图」——无视图时自动落分区承载输入; 原「尚未打开任何平台页面」静默拒载(且页面丢弃返回结果)退役;
- **域名路由分区(B5)**: 输入网址按 `detectPlatformFromUrl` 路由——已知平台落自己分区(登录态进导出链读的 cookie jar), 其余落 web 分区; 原行为=永远留在当前分区, 跨站登录态断;
- **种子页只首载(B6, 收藏语义)**: `navigateTo(platform, targetUrl?)` + `seededPlatforms` —— 平台行=收藏语义「切到该站现场」, 首次激活才载种子页, 再次点击保留现场不重载; 原行为=每次点击强制回种子页;
- **弹窗就地打开(B3)**: `setWindowOpenHandler` 的 http(s) 新页/弹窗改为在当前分区视图就地打开(弹窗式 OAuth 登录态因此落进本分区, cookie 导出链可达), 非 http 协议拒绝; 原 SRC C7「外链一律交系统浏览器」红线按本裁决退役;
- **搜索兜底(B4, 页面)**: 地址栏非网址输入(无点分域名形态)不再硬拼 `https://`(无效主机白屏), 按关键词走百度搜索; 域名/IP/localhost 自动补协议;
- **web 起始页(A2)**: pinterest.com(国内不可达, 首开必白屏)→ baidu.com;
- 实现位置: browser-service.ts(activatePlatformView 提取 + navigateTo 签名扩展 + action 分派重排 + window-open 重写)/platform-meta.ts(种子)/tintin-browser.html(normalizeAddress); 千行红线付账: 抽取脚本三件套(extractorScriptDir/extractionError/buildExtractorScript)提取 `extract-script.ts`, browser-service 980 行; 保留项: 登录徽标/分区隔离/全部下载面; 未清除: 代理支持(需先有代理来源设置面)、密码保存(Electron 分区无此机制)、「服务端」死端按钮(E10, 待产品裁决)。

**收尾批(同日)**: E10「服务端」死端按钮按其标题语义落地 —— 壳侧新增 `resolveServerUrl` 注入(main-hook 用通道 home `tintin/config.json` 的 `server.url` 供值, dsh-tintin-browser 不依赖通道目录约定), `server` 动作改为 navigateTo('web', 服务端地址), 未配置返回人话错误; 页面新增 `#toast` 提示条, `nav()` 统一出口把全部动作的 `ok:false`/异常上屏(消灭本批根因同类的「静默失败」类), `serverBtn` 改走 nav。

## 16.9 浏览器域：网页收藏与每日素材移除(2026-11-04, 用户裁决「每日素材，素材收藏 删除」)

功能扩展行(红框两项)整删, 行剩 3 项(自动上架/素材采集/扩展管理):

- **UI**: `#view-favorites`(网页收藏)与 `#view-dailyassets`(每日素材, 含日期/类型/搜索/排序筛选与「采集今日热点」按钮)两视图 + EXT_ITEMS 两项 + 页面脚本(fv 三件/da 全家含绑定与启动拉取)删除; `.da-*` 卡片 CSS 随删(`.da-btn` 保留——历史「刷新」/扩展「安装」行内按钮仍在用, 注释改小按钮语义);
- **preload**: `getDailyAssets/openDailyAsset/captureHotspots/onHotspotProgress` 与收藏三通道(`mediaStorageGetFavorites/AddFavorite/RemoveFavorite`)暴露点删除; **保留** `revealDailyAsset`(历史视图「定位」在用)与 `mediaStorageGetDownloads/GetSniffed`(历史视图数据源); `mediaStorageClearHistory` 本就无调用方, 未动(非本批后果);
- **壳层**: `browser:getDailyAssets/openDailyAsset/captureHotspots` 三个 handler 删除(唯一消费方=被删视图); 扫描逻辑 `daily-assets-logic.ts` 与热点采集 `hotspot-capture.ts` **原样保留**(纯函数+单测在册; 热点采集经 loopback 门面对 agent 的通路不受影响); media-storage 工厂不动(锚点+下载/嗅探记录仍被历史消费);
- 边界澄清: 媒体包 `global.d.ts` 的浏览器桥段是 **SRC 源项目 `window.tintinBrowser` 契约的只读参考类型**(媒体包零调用), 与现行 `dshDesktopBrowser` 面无关, 不随本批改;
- 后果备注: 「采集今日热点」的 UI 入口随视图消失, agent 侧 loopback `captureHotspots` 仍在; 验证: 页面语法+jsdom 冒烟(功能扩展 3 项/两视图元素不存在/历史与扩展视图切换完好)+tintin-browser 87 用例+check:tintin+包 build 全绿。

## 16.10 浏览器域：App 深链吞掉(2026-11-04, 用户报障「获取打开此'bytedance'链接的应用」弹窗, 裁决「按推荐处理」)

现象=集成浏览器里点 B站页面(广告位)的 `bytedance://` 深链, Windows 弹「获取打开此链接的应用」。根因两层: ①Electron 壳对外部协议**无询问直接转交系统**(`shell.openExternal`), 没有 Chrome 的三道前置防线(用户手势校验/沙盒 iframe 静默拦截/自家确认气泡)——系统查无处理程序即弹; ②B3 批「弹窗就地打开」后, 广告落地页在我们的分区视图里触发深链, 弹窗从系统浏览器转移到产品内。实现:

- **名单**: `PLATFORM_DEEP_LINK_SCHEMES`(platform-meta, 15 项: bytedance/snssdk1128/snssdk1233/snssdk13/douyin/douyinlite/toutiao/ixigua/bilibili/biliintl/xhsdiscover/kuaishou/kwai/ksnebula/weixin) + 纯函数 `isDeepLinkScheme`(大小写不敏感);
- **主帧拦截**: `ensureBrowserView` 的 `will-navigate` 命中名单 → `preventDefault`(页面停在原地) + 打点 `deep link blocked (main frame)`;
- **子帧/兜底**: `registerDeepLinkSwallow` 给 9 个平台分区 session 注册空响应协议处理器(204 + 打点 `deep link swallowed`)——协议处理器存在后 Chromium 不再走外部协议链路, iframe 深链页内消化主页面无损; 注册失败打点;
- **名单外协议不拦**(mailto/tel/淘宝 tbopen 等维持系统行为, 与裁决范围一致, 名单可扩); 登录态/下载链路不受影响(纯导航层拦截);
- 验证: platform-meta 新增两组单例(名单覆盖/大小写与无关协议), tintin-browser 13 文件用例全绿, check:tintin + 包 build 绿。

## 16.11 浏览器域：媒体嗅探三处缺陷修复(2026-11-04, 用户报障「抖音播放嗅探不到视频下载地址」, 裁决「实施」)

嗅探链路(壳侧 webRequest 采集→分区缓冲→页面轮询)自 Phase 3 移植(50124521d8)起**从未端到端工作过**, 三处缺陷:

- **A 壳侧(致命)**: `createMediaSniffer()` 创建语句在 attach 循环之后约 200 行, `mediaSniffer?.attach` 可选链在 null 上静默吞掉 → webRequest 监听从未注册; 循环一次性门(cookieWatchInstalled)使它永远补不上 → **修复=创建上移到挂接之前**(本地 `sniffer` 常量挂接, 免可选链)。
- **B 页面侧**: 平台按钮构建循环里混入缩进异常的 `sniffWatch(p.id)`(合并残留), 在**构建时**逐个执行 → `sniffPlatform` 恒锁平台列表最后一个(即梦AI), 面板每 2s 轮询的永远是即梦的空缓冲 → **修复=移进 onclick**, 点谁嗅探谁。
- **C 挂接面缺口**: attach 循环骑在 `PLATFORM_COOKIE_DOMAINS`(6 下载平台)上, **web/即梦分区从未挂嗅探**——网页浏览器分区的媒体永远嗅不到 → **修复=独立循环覆盖 `PLATFORM_IDS` 全部 9 分区**。
- **顺带接线(裁决内)**: SRC 详情页白名单门——`attach` 增加可选 `pageUrl` 供应方(壳侧供该平台当前页 URL), 页面不在详情页模式白名单内不收; 防 feed 页预加载相邻视频刷屏(SRC 2026-09-02 用户反馈事故, platform-meta 白名单表移植了但从未接线); 无供应方时兼容旧调用面不门控。
- 千行红线付账: `registerDeepLinkSwallow` 提取 `deep-link-guard.ts`(browser-service 988 行时点回撤)。
- 验证: sniffer 新增门控用例(feed 不收/详情收/web 分区口径/旧面兼容), tintin-browser 13 文件用例全绿, check:tintin + 包 build 绿; URL 规则本身对抖音覆盖(`.douyinvod.com`/`video/tos`/`.mp4`/`.m3u8`), 非规则问题。

## 16.12 浏览器域：下载引擎 cookie 分区名修复(2026-11-04, 下载链路审计发现, 裁决「修复」)

`startMedia` 用 `persist:tintin-${platformId}` 现拼分区名, 而 bilibili/xiaohongshu 的真实分区是**别名** `persist:tintin-bili`/`persist:tintin-xhs`(platform-meta)——拼出**不存在的分区**, `sessionFromPartition` 拿到空 jar: yt-dlp 路线的临时 Netscape 与流式路线的 Cookie 头**全部匿名**, B站高画质流(扩展助手双流合并那链)/小红书登录态流下载失败降级。修复: 新增 `partitionForPlatform`(media-downloader, 导出供单测)——`PLATFORM_DEFS[platformId]?.partition ?? 'persist:tintin-' + platformId`(未知名表平台回落原拼接, 缺省保持 `persist:tintin-browser`); startMedia 改走该映射。验证: 新增纯函数映射用例 + 本地 http server 端到端用例(platformId=bilibili 实测请求分区=persist:tintin-bili、请求头带 Cookie=SESSDATA 与 Referer), tintin-browser 13 文件用例全绿, check:tintin + 包 build 绿。抖音/快手/视频号/YouTube/web 直名分区原拼接本就对, 行为不变。

## 16.13 影片/封面会话图片输入声明修复(2026-11-04,1104 事故总根因,用户立项「感知闭环」批)

**总根因实锤**:封面会话带图 QA 的一切怪象(「读取中」无结果/智能体没见过图/像素扫描死循环)的协议层根因=`llm-pi-ai` 的模型行**缺省 `input` 为纯文本**——会话不广播 inline image prompts,用户附图在 ACP 协议层即被拒(`Invalid params: inline image prompts were not advertised`),智能体从未见过用户图,「查看这张图片」全是无图瞎猜。修复=影片(film-acp.ts `filmAgentPatchText`)+封面(cover-acp-bridge.js `writePatch`)模型行统一声明 `input: [text, image]`(服务端 /llm 已 caption-then-main 部署生效,A/B/C 探针三绿,声明即真)。联动解锁:①harness 原生 read-image 工具(模型声明 image 输入后自动可用,1104 探针实证智能体用它看图);②MCP 工具图片块结果可回传(mcp-cover-tools 的 render_preview/read_image 依赖此闸)。端到端探针(.tmp-cover-probe-image2.mjs):带图 prompt 被接受,智能体读图后输出计划先行文本(「计划:①…②用 matting 抠图,把鼠标主体…」),多步工具连跑健康。双文档同步=本文+cover-generation-requirements.md §十四。

## 16.14 浏览器域：抖音解析支持口令(2026-11-04, 用户报障「解析下载并没有执行」, 裁决选 1)

根因=粘贴的是抖音**口令**(`7.97 Z@j.Cu 09/09 UYz:/ 标题`, App 分享→复制口令), 不含 `v.douyin.com` 域名, 解析层(SRC 1:1)按设计拒绝——拒绝文案原只有按钮下方 11px 小红字(右栏窄不可见=「没反应」错觉)。实施(超出 SRC 1:1 的扩展, 依据=本条报障):

- **纯函数**(douyin-parse-logic): `extractDouyinPasscode`——日期锚定(`MM/DD 码:/`)优先、词边界泛匹配退路(lookbehind 排除 https:/ 等 URL 成分), URL 文本不误抓; `buildDouyinShortUrl` 码拼 `https://v.douyin.com/<码>/`;
- **IPC**(media-downloader douyinParse): 302 探测抽 `probeVideoIdFromRedirect` 复用; 分支序=直贴视频页 URL → 短链 302 → **口令码拼短链 302**(无链接时; 失败不在此死路, 喂构造短链落 API 兜底再试); 全败文案改「未找到有效的抖音分享链接或口令」;
- **页面**: placeholder/说明改「分享链接或口令」; 解析失败/下载发起失败 toast 上屏(不再只有小红字);
- 验证: 纯函数 3 用例(日期锚定含实报乱码形态/泛匹配与不误抓/短链拼装与非法码) + IPC 端到端 2 用例(stub fetch: 口令→短链 302→videoPageUrl; 302 失败回落 API 且喂 `v.douyin.com%2FUYz`), 页面语法 + tintin-browser 全量 + check:tintin + 包 build 绿。

## 16.15 浏览器域：yt-dlp 下载目标修复 + 解析/下载分离(2026-11-05, 用户报障「解析没有结果」, 附 `Unsupported URL: https://www.douyin.com/` 截图)

- **引擎目标 bug(老缺陷, 本批截图实证)**: `startMedia` yt-dlp 路线 `urlToDownload = referer || url` 把两条链的参数语义混用 —— 解析链 url=视频页 / referer=站点首页(`https://www.douyin.com/`), 结果 yt-dlp 拿到**首页**报 Unsupported URL(302 解析本身成功, videoPageUrl 被顶掉)。修复: 导出 `resolveYtdlpTargetUrl`——url 本身是合法视频页就取 url, 否则回落 `referer || url`; 嗅探链(url=媒体直链/referer=视频页)保持 SRC 口径不变。三用例回归(解析链/嗅探链/双缺回落)。
- **解析/下载分离(用户裁决)**: 右栏抖音助手改两段式 —— 「解析」按钮只出结果(标题卡+「下载视频」按钮), 点下载才走 `downloadMediaStart`; 重解析自动撤旧卡。文件: tintin-browser.html(dyParseSec 结构 + dyParse/dyDownloadBtn 两函数)。
- 验证: tintin-browser 13 文件用例全绿, check:tintin + 包 build + 页面语法绿。

## 16.16 浏览器域：抖音下载 cookie 双口径 + 标题命名(2026-11-05, 用户报障「下载失败+文件名抖音视频」, 附 `Fresh cookies are needed` 截图)

两项: ①**cookie 导出双口径并取去重** —— 原只走 `cookies.get({ domain })` 域名过滤, 部分 Electron 形态下漏收(分区已登录仍空 jar) → yt-dlp 报 `Fresh cookies (not necessarily logged in) are needed`; 改 **URL 口径(与流式路线同源, 实测可用)优先 + 域名口径补漏**, name|domain|path 去重, 并打点导出条数(`yt-dlp cookies exported: N cookies (平台)`) —— 再失败可直接从统一日志看到 jar 是否为空; ②**标题命名** —— 解析链返回结构原无 desc(只有 API 兜底带), 页面落到「抖音视频」占位; 新增 `extractDouyinCaption`(码段之后/首个链接之前的描述段, 样板话剥离, 无码段不提取), douyinParse 成功返回随文本带回 `desc`, 页面结果卡标题与文件名都改用真标题(如 `操盘百亿的「地产神童」罗兆辉....mp4`)。验证: 纯函数 2 用例(实报样本/样板话与纯链接 null) + IPC 用例断言 desc 回带, tintin-browser 全量 + check:tintin + 包 build 绿。

## 16.17 底部日志条退役 + 会话历史栏删除(2026-11-07, 用户裁决)

- **底部日志条退役**:`dsh-tintin-client-ui/client.js` 的 `tintin-of-logbar`(「官方聊天已接管 ✓ | 诊断 JSON」常驻条,2026-10-24 用户要求加)按用户裁决删除 —— 条本身、4s 轮询(`hasShellChat` 刷文案)、CSS 规则全撤;原生视图底部让出的 22px 收回,**视图铺满舞台全高**(顶部 40px chrome 补偿保留)。诊断走 console 与统一日志(`%APPDATA%TinTinlogsdsh-*.log`),不再占界面。
- **会话历史栏删除**:0.3 聊天列顶部的 ConversationSessionBar(会话切换条)按用户裁决不渲染(chat App.tsx 死分支保留 JSX,升级重放清单项);会话本身照常持久/轮转,对话区从顶铺到输入框。恢复=去掉 `{false ? … : null}` 一处。
- 同批:客户端视图接管检测(`has-shell` 探针)保留在主进程,门禁/排障不受日志条删除影响。
- **提交时序补记(2026-11-07 晚)**:本节文档先随 45638a01d0 单独入库,配套的 client.js 运行时改动仍留工作树待提交——doc-sync 门禁按「工作树 vs HEAD」比对,期间报「运行时改了文档没改」为时序性假红;待 client.js 与本节同批提交后即闭合。
- **时序补记续(2026-11-08 夜)**:运行时改动仍未提交,打包门禁(build-202611082210)同型假红再现——本条即工作树内的文档配对触点;**闭环=client.js 与本节同批提交**,在那之前每次打包都会重演此红。

## 16.17 浏览器域：抖音下载改走嗅探捕获 + yt-dlp 二进制刷新(2026-11-07, 用户报障「下载失败+文件名抖音视频」续)

**上游实锤(本机四组对照实验)**: 当期 yt-dlp(2026.10.26, 源码已读)抖音抽取器**不会算 a_bogus 签名** —— `tiktok.py DouyinIE._real_extract` 裸发 `aweme/detail`(query 只有 aweme_id), 源码 `TODO: Run verification challenge code to generate signature cookies` 明写缺口; 当期抖音服务端对该裸请求必 403 → 抽取器把 403 误报成「Fresh cookies are needed」。对照实验: ①新二进制匿名 → 同错; ②新二进制+全量登录 jar(交接文件 66 条含 ttwid/s_v_web_id/sessionid, 11 分钟新鲜) → 同错; ③+Deno 2.9.8(JS runtimes 由 none→deno) → 同错; ④+Chrome UA → 同错。**cookie/版本/运行时三要素全部排除, 缺口在上游签名实现**。第三方解析 API(dy.xs25.cn)也已失联(curl 连接失败)。同期修了引擎两处: ①yt-dlp 下载目标被 referer(站点首页)顶掉(解析链语义混用, B 站等仍受益此修); ②cookie 导出双口径(当时以为 jar 空)。

**本批实施(下载改走自家已验证链路)**: 解析链下载不再走 yt-dlp —— 「解析」出视频后点「下载视频」= **打开视频页(page.action go, 域名路由进抖音分区) → 嗅探捕获新出现的播放地址(基线差分轮询, 25s 超时) → sniffDownload 流式下载(分区 cookie+referer, 1012 验证过的那套)**; `browser:sniffDownload` 增加可选 `filename`(解析链按视频标题命名, 面板直下保持 URL 尾段名); 超时文案指引「点播放后重试捕获/媒体嗅探面板直下」。

**yt-dlp 二进制与拉取脚本**: fetch-tintin-binaries.mjs 重写 —— yt-dlp 改为**每次打包下载最新 release**(PE 头校验+--version 探针; GitHub 不可达回落旧拷贝并大声告警, 不阻塞打包), ffmpeg/ffprobe 维持旧拷贝; 本机实拉 2026.08.19→**2026.10.26** 成功(curl 直连可用, node fetch 曾超时=间歇阻断)。**二进制刷新对抖音无效但对 B站 m3u8 嗅探/YouTube videoplayback 等 yt-dlp 路线仍是必要升级**。
- 验证: 页面语法 + tintin-browser 全量 + check:tintin + 包 build 绿; 端到端待用户实机(依赖分区播放行为)。

## 16.18 浏览器域：切换机制修复 + 视图底色随主题 + 主题切换(2026-11-08, 用户报障「抖音切 YouTube 无法跳转/网址为空/声音还在/空白界面白底」, 三项裁决)

**切换机制双 bug(11-08 批自查认账)**: ①`activatePlatformView` 会立刻翻转 `currentPlatform`, 而 `navigateTo` 的「同平台重击保持现场」判定写在翻转之后 → 恒真 → **跨平台导航永不发生**, 点击 YouTube 只是切到一个 about:blank 分区视图(白屏+网址栏空); ②种子页加载失败(YouTube 需代理)也标记已播种 → 白屏永久化。修复: 判定前置(`keepState = currentPlatform === platform || (fxg && 视图已存在)`), `seededPlatforms` 整个移除 —— 跨平台点击**必导航**到该站首页, 同平台重击保持现场, fxg 重入保持现场(首入仍载种子)。声音静音(11-08 前批)已在该构建。

**视图底色随主题**: 平台分区视图与内嵌 UI 视图底色原硬编码(#ffffff/#141416) —— 暗色应用里未加载视图白底刺眼; 改 `nativeTheme.shouldUseDarkColors` 动态取值 + `updated` 事件同步全部存活视图。

**主题切换(用户要求新功能)**: 浏览器工具栏新增 ◐ 按钮, auto(跟随系统)/light/dark 三态循环, `localStorage tintin-browser-theme` 记忆; CSS: 暗色媒体查询改 `html:not([data-theme='light'])` 门控 + `html[data-theme]` 显式覆盖 + color-scheme。注意: 切换的是**浏览器壳**(工具栏/面板/各视图), 平台分区里的第三方网页内容仍由各站点自身主题决定。
- 验证: 页面语法 + tintin-browser 全量 + 包 build 绿; check:tintin 红点均属并行会话在途 openfilm-shell 重构(逐次查证归属, 与本批零交集)。

## 16.19 浏览器域：「服务端」标签整体移除(2026-11-08, 用户裁决「浏览器里的服务器这个标签删除」)

11-04 收尾批补活的「服务端」按钮按本裁决整体退役, 整链清除: 页面按钮(bmbar 右侧+onclick)/壳侧 `server` 动作分支/`resolveServerUrl` 注入链(browser-service options+main-hook 传值)/`serverUrlResolver` 模块量。背景沿革: 该按钮原为 SRC「系外浏览器提示位」死端(只回错误文案不上屏) → 11-04 补活(打开配置的服务端地址) → 本批用户裁决移除。验证: 全链零残留(仅存一行墓碑注释)+页面语法+tintin-browser 全量+包 build 绿。

## 16.20 浏览器域：侧栏收起态标题裁字修复(2026-11-08, 用户报障「插件行图标只显示一个字」, 问「从哪个版本开始」)

**自 `v0.2.2-rc.1-20261109-1021` 包始**(上一包 `v0.2.1-rc.1-20261104-1603` 正常)。两包之间宿主演示层(deepseek web)0.2.1-rc.1→0.2.2-rc.1 跟线 + openfilm-shell 0.2.7 升级落地 → 侧栏行 DOM 变形。坏的不是图标(注入的 16×16 线稿 svg 一直在)——坏的是 2026-10-19 的**收起态标题隐藏**：其「第一个叶子 span」启发式 + 侧栏类名宽度查询是按 0.2.1 行 DOM 写的，0.2.2 行 DOM 变形后失配 → 标题没隐藏，窄栏裁成首字(素/运/媒/封/视/浏)。`client.js` 该逻辑自 10-19 后从未改过(git -S 实证)——不是改坏的，是宿主演示层升级震坏的。修复(免疫演示层漂移)：注入标题时打 `data-tintin-title` 标记，隐藏按标记查(不再按 DOM 形状猜)；宽度优先读克隆行自身宿主容器实测值，旧侧栏选择器降为兜底。与并行会话在途 client.js 改动(动画白名单/openDir)不同区域无碰撞。验证: node --check + tintin-browser 全量 + check:tintin + 包 build 绿。

## 16.21 浏览器域：设置入口+页内查找+右键菜单+缩放+快捷键(2026-11-08, 第一批 P0 五项, 裁决「先做第一批」)

界面审计(同日)结论: 无设置面的根因=移植定位是「平台收藏+登录态采集+嗅探下载工具」从未有过设置面; 与 Chrome 差距按 P0/P1/P2 分级列全(多标签/浏览历史/用户书签在第二批)。本批实施第一批:

- **设置入口(#1)**: 功能扩展行新增「设置」⚙; 新文件 `settings-store.ts`(settings.json 存储 + 平台分区 setProxy 应用 + clearStorageData 白名单清除 + 下载目录) —— 设置项: 主页按钮目标(空=平台首页, home 动作优先读)/地址栏搜索引擎(百度/必应/谷歌, normalizeAddress 接线)/代理(system/direct/manual+规则, 保存即生效, 取代 11-08 的纯 system 循环)/清除浏览数据(全部或单平台, Cookie 清除=退出登录带 confirm)/下载目录展示与打开;
- **页内查找(#5)**: `browser:findInPage/stopFind` + found-in-page 回推(ordinal/total); 页面浮条(↑/↓/×, Enter 下一处 Shift+Enter 上一处, Esc 关); Ctrl+F 开;
- **右键菜单(#6)**: 新文件 `context-menu.ts`(导航/链接三操作/图片复制另存/编辑剪切复制粘贴/缩放三档);
- **缩放(#7)**: Ctrl+=/-/0 步进 ±0.5, 百分比 toast 上屏(右键菜单同走 zoomStep);
- **快捷键(#8)**: 平台视图内 Ctrl+F/L/H/=/-/0/F5/Ctrl+R 由壳 before-input-event 转发 `tintin-browser-page:ui`(find-open/focus-addr/open-section/toast); 页面壳层同键直处理(查找/地址栏/历史视图), F5=刷新;
- 验证: 页面语法+jsdom 冒烟(设置页 14 元素/扩展行含设置/查找条默认隐藏+Ctrl+F 打开)+tintin-browser 全量+包 build(严格 tsc 抓到 ClearStorageDataOptions storages 可选属性与 popup exactOptionalPropertyTypes 两处, 已收窄)绿。
- 遗留对照: findBar 默认 display 由 style 属性首帧为空(jsdom 无初始解析)——实际浏览器有 style="display:none" 内联, 冒烟断言改读元素存在+Ctrl+F 开关行为, 非缺陷。

## 16.22 共享聊天源码第二消费方(封面会话页)契约清偿(2026-11-09, 用户报障「新建封面项目右侧会话空白」)

- **根因**:0.3.0 升级(§16.9)给共享桥契约 `AppBridge` 加了必选成员 `starterSkills`(空会话技能卡), 影片桥补了实现而**封面桥(chat-shell/cover-chat-bridge.ts)漏配**——封面载荷编译新共享源码后, 新项目=空会话挂 `ProjectStarters` 时 `app.starterSkills()` 同步抛 `not a function` → React 整树卸载=右栏白屏; 老项目走 `LiveConversation` 分支不挂该组件故无感。错误日志当日 11:41 三条实证。升级重放清单当时只盖了影片桥=第二个消费方不在名单。
- **修复(方案 1+3, 用户确认)**:①封面桥补 `starterSkills: async () => []`(与影片侧同款空实现);②封面桥对象按共享 `AppBridge` 类型标注(`typeof import(app-bridge)['app']` + `Record<string, unknown>` 放行封面扩展成员)——上游契约再变, 缺方法即刻类型报错;③运行期双保险: 新增 `test/cover-chat-bridge-contract.test.ts` 结构门禁(jsdom 导入桥对象 ⇄ 解析 AppBridge 源码逐必选成员比对 + `starterSkills` 回归断言 + **staging 载荷含 starterSkills 调用链断言**防旧载荷带病上机);④流程: 本节即升级重放清单补项——**今后 OpenFilm shell 升级必须同步重建封面 chat-shell 载荷(node scripts/stage.mjs)并跑封面契约门禁**。
- **契约对齐连带(类型层, 零行为变化)**:桥对象上类型后既有实现的 12 处类型松散显形, 已逐处收窄(helloMeta/libraryPage 的 catch 显式返回类型/`tintin-agent` 行 `as RosterAgent`(disabled 为封面扩展键)/agentStates `install: ''`(契约必选 string)/disconnect·describePaths·skills.list·texts 显式 Promise 断言/previewFolder `as const` 字面量); tsconfig 补 `paths` 映射 `openfilm/studio-ui/*`→vendor 的 `openfilm/studio/ui/src/*`(host.ts 仅依赖 React, 解析安全)。
- **边界(架构事实)**:chat-shell 不进包 tsconfig include——include 会经 cover-chat-main→mount→App.tsx 把共享聊天树全量源码拉进编译(83 个上游类型债), 门禁面收缩为「桥文件经测试 import 链被 follow」。共享树本身仍无 tsc 覆盖(影片侧同样无 tsconfig), 上游债不归本仓清偿。
- 验证: 封面 103 用例(含新契约 3 条)绿 + 包级 typecheck 恢复既有基线 37 红(全为 test 文件历史漂移, 本批净增 0) + root typecheck 0 红 + check:tintin 全绿 + staging 载荷重建(cover-chat-B9TxgjXe)逐字节新鲜。

## 16.22 浏览器域：多标签页+浏览历史+用户书签(2026-11-08 第二批三项, 裁决「第二批开始」)

- **多标签(#2, 架构项)**: 纯逻辑 `tab-model.ts`(建/关/激活/更新/平台查找, 上限 12, 关闭后继=右邻优先左邻兜底, 5 用例) + 引擎 `tab-engine.ts`(标签 view 创建=同平台共享分区/登录态隔离不变, 深链拦截/右键/快捷键/查找/历史与平台单视图同语义; 三 IPC tabOpen/tabClose/tabActivate, 池状态依赖注入回写宿主)。页面: 地址栏下 tab 栏(活跃态/×关/＋新=当前平台), 状态推送含 tabs+activeTabId。平台行单视图语义原样保留(标签池空走 browserViews 兜底);
- **浏览历史(#3)**: `history-bookmark.ts` —— 分区 did-navigate 记录(同 URL 去重置顶, 全局 500/每平台 100 双环形上限), history.json 持久化; 「历史」视图改三段口径(访问 50+下载 30+嗅探 30, 打开按钮回跳); **地址栏建议**: 输入 ≥2 字符模糊匹配最近 8 条, ↑↓ 选择 Enter 跳转;
- **用户书签(#4)**: 地址栏星标(☆/★, bookmarkToggle 翻转), bookmarks.json 持久化, 上限 200。(注: 11-04 删的「网页收藏」视图是嗅探媒体收藏口径, 与本批网页书签不同物, 未恢复);
- **千行付账**: browser-service 1109→968 行 —— tab 引擎提取 `tab-engine.ts`(161 行, 依赖注入回写池状态) + 页面下载栏镜像提取 `page-downloads.ts`(锚点 browser:bili-ext-dl 随迁并登记注释);
- 验证: tab-model 5 新用例(14 文件 107 用例全绿)+包 build(严格 tsc)+check:tintin(锚点迁移后 83 锚点一致)+页面语法绿。多标签端到端(切标签边界/关闭后继/标题回推)待重打包实机验收。

## 16.23 浏览器域：视图底色改 web 层主题判定(2026-11-08, 用户报障「白底还在, 不是说跟客户端主题吗」)

11-08 前批的 `themedBackground` 读 `nativeTheme.shouldUseDarkColors` —— 其语义=「系统深浅 + themeSource 覆盖」, 而应用的深色是 **web 层刷的 `body[data-ds-dark-theme]`**(theme-presenter, 不经过 nativeTheme): 应用内主题偏好=「跟随系统」且 Windows 本身为浅色时, 界面深色(误导)而 nativeTheme 报浅色 → 视图白底。这正是媒体三视图 1018 报障「三视图深色与原生不统一」的同一判定洞(hostTheme.ts 头注的教训, 此处又踩一遍)。修复: `themedBackground` 改 **web 层真值判定** —— 主进程从宿主窗口 `executeJavaScript` 探测 `body[data-ds-dark-theme]`/`html[data-ds-theme-source]`(hostTheme 同链), 注册时+宿主 dom-ready/did-navigate(含页内)探针持续刷新, 变化即同步全部存活视图; `nativeTheme` 降为探测不可达时的兜底。教训入册: **凡视觉主题跟随, 一律读 web 层挂载点, 不读 nativeTheme**(1003 二次触犯)。行数: browser-service 1000 压线内。验证: 14 文件 107 用例+包 build+check:tintin 绿。

## 16.24 浏览器域：登录徽标误报修复 + 标签导航地址栏补线(2026-11-08, 用户报障「只有抖音登录了但都显示已登录」+「跳 YouTube 地址栏空」)

- **登录徽标误报(用户实锤: 小红书弹登录框行上亮「已登录」)**: 判据原=「分区里该平台域 cookie 数>0」——任何访问都会落匿名功能 cookie(ttwid/设备指纹等, 11-07 取证匿名 jar 即 62 条), YouTube/小红书全程未登录也亮。修复: platform-meta 新增 `LOGIN_COOKIE_NAMES`(各平台会话级 cookie: douyin=sessionid 族/bilibili=SESSDATA/kuaishou=web_st 族/xiaohongshu=web_session/youtube=SID 族/weixin)+纯函数 `hasLoginCookie`, `browser:loginStatus` 改会话 cookie 判定(counts 值语义=1/0, 页面 n>0 判定不变); 2 新用例(会话判登录/匿名 jar 不误报/未知平台不登录);
- **标签导航地址栏空**: 标签路径回推了 tab 栏但**漏推 `tintin-browser-page:state`**(地址栏/导航按钮数据源, 平台单视图有 pushPageState、标签五处焦点/导航点全漏)——跳几次后有了=某次平台行路径补推。修复: tab-engine 五点(tabs did-navigate/page-title-updated/tabOpen/tabActivate/tabClose 焦点迁移)接 `deps.pushState`(宿主 pushPageState 注入);
- 验证: 14 文件 109 用例+包 build+check:tintin 绿。

## 16.25 浏览器域：地址栏「发起即显示」正常浏览器语义修复(2026-11-08, 用户报障「点 YouTube 地址栏还是空, 等加载才有」, 质问「加载逻辑是不是把正常浏览器改了」)

是——地址栏显示时机接错了信号：只依赖 did-navigate（导航**确认后**）推地址栏，did-start-loading 只推平台单视图、标签路径没有；YouTube 慢/不可达时 did-navigate 迟迟不来 → 地址栏一直空（commit 前 `getURL()` 返回 ''，页面还因焦点保护保留旧值）。修复=正常浏览器三段语义:

- **发起即显示**: 新增 `pendingNavUrl` 意图池——平台行 navigateTo/标签 seed/弹窗就地打开三处 loadURL **之前**登记目标 URL 并立即 pushPageState; pushPageState 加载中且主框架 URL 未定时用意图 URL 占位;
- **转圈**: 标签视图补 did-start-loading/did-stop-loading 推送（原只有平台单视图有）;
- **真实接管**: did-navigate（commit 确认）清意图、标签 URL 元数据更新; did-navigate-in-page 补标签 URL 同步（did-commit 事件在当前 Electron 类型面不存在, 已验证改用）;
- 验证: 14 文件 109 用例+包 build 绿。点击 YouTube 瞬间: 地址栏= https://www.youtube.com/ + 转圈; 不可达时保持占位+终态回真实值（空/错误页）。

## 16.26 浏览器域：抖音配对下载修复(2026-11-08, 用户报障「解析后点下载只下音频无进度, 嗅探列表点视频那条才对, 每点一次列表多两条」

三问同根: **嗅探器修复后第一次正常工作暴露了「抓第一条流」的缺陷** —— 抖音播放器同时发视频流+音频流两组 douyinvod 请求(嗅探列表成对出现=问题3), 解析链捕获差分里 `break` 在第一条 → 抖音音频流先到 → 只下音频且秒完成(无进度=小文件直下 1-2s 完成即撤行, 问题1); 用户在列表手点 badge=「视频」的那条=确实点中了视频流(问题2, 与按钮同引擎、唯一差别是选没选对流)。修复:

- **配对捕获**(页面 dyStartSniffDownload): 差分里选 badge=视频 的首条为主流, 同批音频流作 `audioUrl` 一并交引擎; 视频流先到而音频未现时多等一拍(6s 内);
- **audioUrl 直通**(壳层 sniffDownload): 可选 audioUrl 透传 startMedia → 引擎既有**双流下载+FFmpeg 合并**路线(B站扩展链同款), 进度=双流聚合(视频 x% · 音频 y%);
- 嗅探面板逐条「下载」保持单流语义不变(高级用户可单下音频/视频); 行数: browser-service 1000 压线内。验证: 14 文件 109 用例+包 build+check:tintin 绿; 端到端待重打包实机(标题命名+双流合并+聚合进度)。

## 16.27 浏览器域：下载入口收敛+后台标签捕获+嗅探误判修复(2026-11-08, 用户三问「media.mp4 谁下的/两个下载按钮/捕获中反复从头播放退全屏」+ B站嗅探刷屏)

三问同源互咬: **media.mp4=Chromium 原生 will-download 接管**（douyinvod 无尾段文件名→占位名；来源=捕获流程把当前视图导航到视频页，部分媒体响应触发原生下载）——同时这个导航让**正在看的页面被切走、配对窗口跨导航边界混乱、多轮 go 反复重载**（=反复从头播放+退出全屏, 问题 3）; 面板逐条「下载」与解析卡「下载视频」双入口并存（问题 2）。**B站嗅探刷屏**: isMediaUrl 的 SRC 照搬规则是无边界 `includes('.ts'/'.m4s')`——B站埋点 `data.bilibili.com/log/web` 的 query 恰含这些子串, 每次上报被抓成「音频」刷屏。修复:

- **后台标签捕获**: dyStartSniffDownload 改 `tabOpen({platform:'douyin'})` 开后台标签承载视频页, 当前页面/全屏/播放**零打扰**; 捕获成功或 25s 超时都关后台标签（media.mp4 随原生接管源消失而绝迹）;
- **下载入口收敛(用户裁决「一个视频不要有两个下载按钮」+「全删面板下载按钮」)**: 媒体嗅探面板与 B站助手推送区改**纯诊断展示**（名称+类型徽标）, 下载入口唯一=解析卡「下载视频」; sniffBusy/biliBusy 孤儿清理;
- **isMediaUrl 边界修复**: 扩展名必须出现在**路径段**（/ 后 ? 前）, 替代无边界 includes; 新增埋点/日志主机黑名单（/log//data.bilibili.com/report）; 2 新用例(埋点不误报/路径段边界), 14 文件 **111 用例**全绿;
- 验证: 页面语法+包 build+check:tintin 绿; 行数 browser-service 1000 内。端到端待重打包实机。

## 16.27 封面工具面:仿封面生成+拆解提字(2026-11-09, 服务端能力批核实后接线, 用户裁决「开工」)

- **服务端能力核实(先于实施, 探针全实测)**:comfygen 健康(v4.30, 1020 的 422 已消);`/generate/cover` 参考图三选一(script_id/images/material_ids)+文案至少其一(title/prompt/selling_points), `images` 收**服务端路径**(base64 会被当路径报「产品图不存在」);本机参考图上传端点=`POST /api/storyboard/scripts/product-upload`(multipart files 数组→返回服务端路径数组, 实测 645KB 全链 completed);**新增 `/material/ocr`**:逐行文本+`box` 像素坐标+`box_rel` 相对比例+置信度(带字图实测两行全中)。
- **工具接线**(cover-tools-mcp.js, 三工具→五):①`imitate_cover`(仿封面生成): 参考图 resolve→product-upload 上传→/generate/cover 接单→/tasks/unified 轮询(3s 间隔/420s 上限)→产物下载→PNG 魔数校验→落盘双写(项目目录+素材三写位, imitate-<ts>.png);产物=无分层整图, 返回 note 指引组装路径(看图→matting 抠元素→写 props→render_preview);1111 验收回显: person 完成态回显 face_similarity{score,threshold,pass}+face_similarity_mode(result 顶层优先/shots_done[0] 兜底, pass=false 加警示;2026-11-11 API 文档契约+真链双单实证 score 0.761/0.78 过 0.65 门)。②`ocr_image`(拆解提字): /material/ocr 透传 text/lines(含位置框)+note 指引按 box_rel×模板宽高换算文字层位置。**服务端地址/路径安全复用 matting 同款**(getServerUrl+resolveImagePath 越界守卫, 冒烟实证项目目录外路径被正确拒绝)。
- **SKILL.md 同批**:通道表三→五工具;新增「仿封面与版式拆解」节(工具用法+典型流: ocr 拆版式→imitate 生底图→matting 抠主体→组装 props→render_preview);生图节守规补 imitate_cover 例外(内置上传通路, 不再要求先传素材库——1106 缺口由服务端更新打通)。
- 验证: 工具用例 7/7(mock 全链: 上传 multipart+生成载荷契约断言/无文案本地拒绝/编排失败错误原文上返/OCR lines 结构);真服务端端到端冒烟 40 秒全通(产物 704x1248 视觉成立+PNG 魔数+双写落盘);封面 105 用例全绿;typecheck 净增 0;载荷已 stage(逐字节新鲜)。doc-sync 现红三文件(browser-page-preload/main-hook/client-ui)为并行浏览器域批在途, 归属其批次。

## 16.28 doc-sync 时序补记:浏览器域文档先行提交、运行时在途(2026-11-10 打包门禁假红清偿)

- **形态**(1107 同款):§16.21(设置入口/页内查找/标签/历史书签桥)、§16.23-16.26(浏览器域各批)的**文档已随批次提交入库**(port.md 工作树干净), 而对应运行时三文件仍**在途未提交**——`browser-page-preload.ts`(+22 行: 设置 get/set/clearData/openDownloadsDir+页内查找 findInPage/标签 tabOpen 族+历史/书签桥, 内容与 §16.21/16.23 逐条对应)、`main-hook.ts`(-2 行: resolveServerUrl 移除,「服务端」标签退役 §16.19)、`client-ui/client.js`(日志条退役 §16.17+原生视图铺满)。doc-sync 的工作树比对(runtime M + docs 不在 changed)→ 假红挡 builder。
- **清偿**:本节即工作树触碰(port.md 重新出现于 changed), 比对通过;**闭环=浏览器域运行时三文件与文档同批提交**(归属浏览器域会话批次)。

## 16.29 升级 OpenFilm 0.3.0→0.3.1(2026-11-10, 用户指令「集成的视频剪辑已经升级到 0.3.1」)

- **上游**:检出版 `a85a80a9742981f0f77f61df88a2780984f8f3fb`(`v0.3.1^{commit}`;直接 `rev-parse v0.3.1` 得注释标签对象会炸本地克隆检出——升级必查真实提交);234 文件改动, 交集面 111 文件, 其中 8 个补丁文件被上游动过需重放。runtime npm 包 0.3.1(fetch-openfilm-runtime 2b 步自动重挂 tintin provider 到 providers/index.mjs)。
- **fetch-openfilm-shell**:FILES 增 `apps/desktop/src/openfilm-models.mjs`(0.3.1 新跨树导入, chat/state/local-agent-store.ts 引 `../../../src/openfilm-models.mjs`, 缺它构建即炸)。
- **补丁重放**(上游未动=直接恢复: BrandLogo×2、CustomServices 结构化备注、prompt-text/PromptPill 产品族;上游动过=在新 0.3.1 上重放: agent-definitions.mjs(openfilm/antigravity 新行+tintin-agent)、host.ts show-skills、ProjectView 命令分支+SkillsDialog 渲染、LibraryDrawer 在线素材(TDZ 安全: 效果链挪到 `cat` 声明后)、SkillsPane 服务端组、chat App.tsx 产品@引用、app-bridge products 接口、chat i18n ×5 groupProducts、studio i18n ×5 gallery 34 键重合并)。
- **坑×3**:①SkillsDialog 剥掉 `t('skills.button')`(0.3.1 studio i18n 无该键, 字面量「技能库」);②0.3.1 上游改 SkillsPane 图标导入(Server/Trash2→RefreshCw), 重放的服务端组复用 Server/Trash2 → **CDP 实机抓到 `Server is not defined` 白屏**(技能类目点开即 ReferenceError), 导入行补回三图标——静态门禁不查 lucide 图标存在性, 运行时冒烟是唯一关卡;③i18n 重合并脚本从 HEAD 摘值自带尾逗号再补逗号=双逗号, 全量 sed 清偿。
- **验证**:bundle 204/204;check:tintin 全绿(83 锚点);CDP 实机四件:studio 0.3.1 启动零渲染错;设置→服务 TinTin 服务端卡=7 模型实名(IndexTTS/Whisper/MusicGen BGM/SFX/Matting 抠图/ComfyGen 图片/ComfyGen 视频/Stock Images)+无假 GPT 名+服务地址上屏;素材抽屉→技能=服务端组+发现+已安装全渲染零错;新 dist 携 groupProducts(产品@引用)。
- **重放清单机锚化(2026-11-10 用户指令「锚定已实现的修改,防升级丢失」)**:vendor 树补丁重放清单从散文铁律升为 `scripts/tintin-anchors.json` 的 39 条 grep 锚(83→122 锚/45→75 文档)——openfilm-shell-src 15 个补丁文件(BrandLogo×2/SkillsDialog 技能库/SkillsLibrary/CustomServices ServiceNote/prompt-text+Pill 产品族/host.ts+ProjectView show-skills/LibraryDrawer tintinOnlineLibrary/SkillsPane useServerSkills+**图标导入行 `RefreshCw, Server, Star, Trash2`**(0.3.1 Server is not defined 事故定锚)/chat App 产品发送+状态/app-bridge products/chat i18n ×5 groupProducts/studio i18n ×5 serverRemoveHint+tintinOnline)+agent-definitions(tintin-agent/openfilm/antigravity 三行)+bundle 侧(TinTin provider TINTIN_SERVER_URL/mergeTinTinProvider/studio-runtime 注入/fetch-runtime 2b 步/fetch-shell openfilm-models.mjs)。此后每次 `fetch-openfilm-shell` 清树后漏放或放错的补丁,**verify-tintin-gate 直接红**;锚的是 tracked 源文件(vendored runtime gitignore 树不锚,避免干净克隆即红)。
- **注册面机锚化(同指令续批,122→140 锚/75→84 文档)**:升级会冲掉的**非 OpenFilm 定制面**也入锚——①`.yarn/patches/dshmarket-desktop.patch` 三语义(dsh-market 自更名缝/holdYoungReleases 桌面宿主更新闸/provideNpmVersions 版本喂入;market:prepare 每次重接线,丢 hunk 即静默丢功能)②根 package.json 三个 patch 注册(dshmarket/app-builder-lib/esbuild)③六包 `"dsh": {` face(Loader 只为挂载+声明 dsh.client 的包进 web 启动图,1017 教训:缺一即视图空白)④cordis.patch.yml 六挂载(tintin-client-ui/host/media/cover/creation/ops,丢挂载=整子应用卸载)。

## 16.28 浏览器域：样式全面美化对齐视频剪辑设计系统(2026-11-08, 用户裁决「浏览器的样式也要参考视频剪辑 全面美化」)

参照面=视频剪辑(媒体包)的 **Luosiding 设计系统**(tintin-tokens.css: indigo 品牌蓝/slate 中性阶/radius-xl 12px/easing-out/卡片低饱和罩层+accent 光晕), 暗色中性面/字/边**逐值对齐原生 dsw-alias**(design-platform.css 实值: layer-1=bluish-875 #232324 / layer-2=850 #2c2c2e / layer-3=800 #353538 / base=950 #151517 / label-primary=bluish-50 #f0f1f5 / label-secondary=bluish-300 / border=白 6%·10%)。浏览器页是独立 webview 载体(宿主 alias 变量不注入本页), 故按宿主值**静态落地**、以 [data-theme]/媒体查询双轨切档(既有主题三态机制不变)。改动:

- **token 基座**: --bg/surface/surface-2/surface-3/line/line-strong/ink/ink-2/muted/primary(indigo-500 亮·indigo-400 暗)/primary-soft/accent(violet)/ok/bad/star/radius(8·10·12)/easing(含 out)/shadow(1·3)/wash 全套语义变量, 暗色一档齐备; 新增全局细滚动条(原生同款);
- **工具条/标签栏/地址栏**: 表面阴影分层, 图标钮 primary-soft hover+按压缩放, 地址栏 focus 光环(0 0 0 3px primary-soft), 标签 active=primary-soft+底边指示条, 星标金色态统一;
- **按钮族**: 新 `.btn-primary`(解析/下载视频: indigo 底+hover 抬升+按压缩放), da-btn/li-btn/sn-btn/al-btn 全部过渡化; 下载条进度 fill 改 indigo→violet 渐变;
- **卡片族**: li/sn/al 卡统一 radius+hover 边光; 右栏 h4 小节标题(字距+虚线分隔); hostTip 胶囊化(color-mix 反色+blur); 查找条 shadow-3; 视图入场动画(view-in 0.28s, .view.active 触发);
- 验证: 页面语法+jsdom 冒烟(结构完整/btn-primary 挂载/面板无 sn-btn 渲染/扩展行含设置)+14 文件 111 用例+包 build+check:tintin(140 锚点)绿。

## 16.29 浏览器域：后台标签捕获两缺陷修复(2026-11-08, 用户报障「下载失败(未捕获到播放地址)+解析成功点下载视频导致当前界面关闭」)

> 已被 §16.30 取代：捕获改独立隐藏窗口；`openTab` 的 background/url/autoplay 扩展与 tab-model 兜底语义已整体回退。

11-08 后台标签批的实机暴露: ①**「界面关闭」= tabOpen 把捕获标签扶正 activeId**（openTab 默认激活+引擎 focusPlatform/attachActive）→ 用户当前视图被摘下幕, 25s 后关捕获标签又挂回来=「关了又回来」; ②**捕获 25s 超时失败**=两个因素叠加——后台标签无人看就不播放 → 抖音播放器不发媒体流(捕获对象根本不存在) + 基线快照在 tabOpen 之后抓(被焦点切换污染)。修复:

- **`openTab` 增加 `{background:true}`**: 入池但不改 activeId（无活跃标签时兜底激活）, 引擎 tabOpen 同旗标跳过 focusPlatform/attachActive —— 捕获标签真的在后台, 当前视图不被摘;
- **捕获标签直载+自动起播**: tabOpen 新增 `url`（直载解析出的视频页, 不落种子页）与 `autoplay` 旗标（did-finish-load 后注入脚本: muted play video + 模拟点击播放器 10 次/800ms 步进）→ 媒体流真正发出来;
- **基线前置**: 页面流程改为 tabOpen **之前**快照当前缓冲（baseReady 门）, 不被焦点变化污染;
- 验证: tab-model 新增 background 用例(入池不抢焦点/无活跃兜底激活), 14 文件 **112 用例**全绿+包 build+check:tintin(140 锚点)绿; 端到端待重打包实机。

## 16.30 浏览器域：捕获页移出标签池(2026-11-11, 用户裁决方案 1「按方案1修改,根治」)

报障:解析成功后点「下载视频」, 左边正在播放的页面被换掉/重载。根因=捕获走同窗后台标签(§16.29): `openTab` 的 background 仅在已有活跃标签时生效, 平台行直开、标签池为空时捕获标签被扶正 activeId; 标签栏出现改变 `#view-host` 尺寸 → bounds 上报 → `layoutBrowserWindow` 按 activeView 把捕获标签贴到主区, 原视图被摘下并静音; 捕获结束关标签再贴回(期间地址栏也显示捕获页 URL)。实现缺陷, 与抖音站内行为无关。

修复: 捕获不再用标签, 改**独立隐藏 BrowserWindow**(`dsh-tintin-browser/src/browser/sniff-capture.ts`):

- 不进 tabPool/tabViews、不挂任何 contentView、不推 tabs/state → 浏览器 UI/地址栏/当前视图零感知; 结束/超时/失败只销毁隐藏窗;
- 分区与平台视图一致(`persist:tintin-<id>`)→ session.webRequest 嗅探照常命中; `backgroundThrottling:false` + 静音起播注入保证隐藏窗也发流;
- `openTab` 的 background/url/autoplay 扩展与 tab-model 的 background 兜底语义**整体回退**(无消费方, 且正是本次缺陷来源);
- 嗅探三 IPC(list/clear/download)迁入 sniff-capture.ts(千行付账: browser-service 1000→983 行); 嗅探详情页门控优先读捕获页 URL(用户在别的平台页面也能抓); `sniffDownload` 支持显式 platformId/referer(捕获与当前平台解耦);
- preload 增 `captureOpen/captureClose`; 页面流程改为 captureOpen(captureId) → 轮询 → captureClose → sniffDownload(platformId=douyin, referer=视频页); 打开失败/桥缺失立即收敛按钮, 不再空转 25s;
- 验证: 浏览器包 15 文件 **114 用例**全绿(新增 sniff-capture 请求校验 3 用例); tintin 插件 typecheck 绿; check:tintin(140 锚点/13 基线)绿。

## 16.31 浏览器域：下载栏完成行「打开目录」按钮(2026-11-11, 用户指令「红框处为进度条，下载完成后要有显示打开目录的按钮」)

红框=浏览器底部下载栏(#shelf)。改动:

- **完成行「打开目录」**: `downloads:done` 载荷本就带 `finalPath`(media-downloader/download-manager 两条链都发), 完成行渲染 `da-btn` 小按钮 → `bridge.revealPath(finalPath)` → 既有 `browser:revealDailyAsset` 通道(壳侧 `shell.showItemInFolder` 高亮该文件); preload 增 `revealPath` 别名(同通道, 语义分开免误读);
- **完成行不再 4 秒自动撤行**(撤了按钮就没意义), 留在下载栏(区域限高滚动)直到本会话; 错误行维持 4s 自动清;
- **顺带修进度行 NaN**: media-downloader 的 progress `speed` 字段承载的是进度消息字符串("下载中 1.2 MB/s"/"视频 50% · 音频 30%"), 页面 `fmtSpeed` 按数字计算对字符串得 NaN → "45% · NaN KB/s"; 改为字符串即展示文案、数字才走速率格式化;
- 验证: jsdom 冒烟(进度行消息速率无 NaN/完成行有按钮/点击 revealPath 带 finalPath/完成行 4s 不撤/错误行 4s 撤)+插件 typecheck/build 绿+check:tintin 绿。

## 16.32 浏览器域：B站嗅探面板隐藏+助手下载按钮恢复(2026-11-11, 用户报障「右边列表不需要这么多+右边没有下载按钮，是没解析出来的吗」)

两个问题一个根源: §16.27「下载入口收敛」只考虑了抖音(解析卡兜底), B站的**唯一下载入口**(助手推送区按钮)被删成纯展示=零入口——解析其实成功(推送区「1 条 · 1080P 高码率」就是), 只是没按钮; 而嗅探面板在 B站刷的是 DASH 分片流(mcdn.bilivideo/mountaintys/mqpbk 等 PCDN 域名每几秒一片), 单抓一片不可播, 对用户纯噪音。改动:

- **B站隐藏嗅探面板**: sniffWatch 对 bilibili 隐藏「媒体嗅探」标题+列表(清空按钮随标题隐藏), sniffTick 对 B站跳过轮询; 其他平台不变;
- **助手推送区恢复「下载」按钮**: 回退 §16.27 的纯展示化, 恢复 SRC downloadBiliExtLink 口径(0dd1bc8b3a 原实现 1:1)——每条卡 badge+「下载」按钮, 点击 `downloadMediaStart({url, audioUrl?, title, filename: dl.download||标题, referer:地址栏||bilibili, platformId/subDir:'bilibili', useYtdlp:false})`, 双流 FFmpeg 合并; biliBusy 按 url 防重复, 成功「已提交 ✓」2.5s 回落, 失败「失败」;
- 下载入口全景(「一个视频一个按钮」语义不变): 抖音=解析卡「下载视频」(嗅探面板仅诊断), B站=助手推送区(嗅探面板隐藏), 其余平台=嗅探面板诊断(无下载按钮, 与 11-08 收敛一致);
- **B站下载=共享下载栏**(用户追问「底部像抖音一样的进度条+打开下载目录」): B站按钮与抖音解析卡走同一 `downloadMediaStart`→media-downloader 引擎→同一 `downloads:progress/done` 总线→同一底部下载栏(§16.31 的进度行+完成行「打开目录」平台无关, B站自动生效);
- 验证: jsdom 冒烟 17 断言(B站嗅探面板隐藏/抖音可见/推送区卡片带按钮/点击带 platformId=bilibili+audioUrl 双流参数/**B站下载在共享下载栏出进度行(30% · 下载中 2.5 MB/s)与完成行打开目录(点击 revealPath 带材料库 bilibili 子目录路径)**)+插件 build 绿+check:tintin 绿。

## 16.33 OpenFilm 产品面板:图标/开关/贴输入框(2026-11-11, 用户裁决,openfilm-shell tintin-products.ts)

composer 工具条「选择产品」面板三处对齐官方质感:

- **图标**: 📦 emoji → lucide Package SVG(16px/stroke 1.75, 与官方工具行 LibraryBig/Plus 同一画法);`aria-pressed` 走官方 `.openfilm-composer-tool[aria-pressed=true]` 按下态;
- **显隐开关**: fab 再点一次=关闭(setOpen 收口显隐+aria-pressed), close 键同走 setOpen——与在线素材按钮同款开关语义;
- **贴输入框**: 面板底=输入框顶(`[data-prompt-shell]` composer 卡片根为锚, MentionMenuPlugin 同款), 替代原 128px 固定预留(面板不再悬空一段);锚缺失退回 128px 兜底;面板补 `box-sizing:border-box`(边框计入定位尺寸,否则 1px 边框把面板底压过输入框顶 2px);
- 验证: dsh-tintin-bundle 22 文件 204 用例全绿;check:tintin/热调载荷新鲜绿;独立渲染面探针(harness=假 composer 列+假 products 桥,静态服务+浏览器实测)=打开时面板底=输入框顶(634==634)、面板宽=列宽(420==420)、点开→再点关→再点开序列与 `aria-pressed` 同步、图标与素材按钮同类(`.openfilm-composer-tool`)且为 SVG 无 emoji(2026-11-11 实测,与实现同车提交)。

## 16.34 设置页「按功能测试连接」面板整体退役(2026-11-12, 用户指令「这个原来dsh里不需要的删除」)

设置页模型卡片下方的「按功能测试连接」注入面板(LLM/OCR/向量/TTS/ASR 五行探针+「全部测试」)是移植期自加的诊断面,上游 DSH 没有——按用户指令整体删除:

- `dsh-tintin-client-ui/client.js`: 删 `installCapabilityTests()` 全函数(面板构建+MutationObserver 自愈注入+五探针),`apply` 不再调用、插件对象不再导出;包头注释同步收窄为仅 OpenFilm 壳。上游「添加模型提供商」按钮(0.1.5「添加提供方」→0.1.7 改名)是注入锚点兼上游原生件,**保留不动**;
- `dsh-tintin-bundle/client.js`: 三处指路面注释(「按功能测试连接在 client-ui」等)随实现移除;
- 面板消费的桥面成员(`window.tintin.server.llmModels` 等)是 tintin 桥公共面,另有/可能有其它消费方,不随面板退役;
- 验证: 两 client.js `node --check` 通过、全仓 grep 零残留;check:tintin 绿(与实现同车提交)。

## 16.35 视频剪辑服务端技能:版本显示+更新(2026-11-12, 用户裁决「对齐封面技能管理」)

用户问「视频剪辑内的技能没有版本显示吗,没有更新显示吗」。盘点:版本只在详情弹窗/展开行显示服务端行的 `version`(§16.6 的 detail 透传),**已装副本无版本账本、无更新判定、无更新入口**——服务端改了技能,本机「已安装」永远显示已安装。封面技能管理(skills-modal.tsx)早有全套:装位 `skill.json`/SKILL.md frontmatter 记版本 → `versionNewer` 分段数值比较 → 「⟳ 有新版本」徽标+「更新」按钮(重装覆盖)。本批把同一口径接到视频剪辑两条表面(媒体抽屉技能页 SkillsPane 的服务端组 + 聊天技能弹窗 SkillsLibrary 的服务端 tab):

- **版本账本(main-hook.ts)**:服务端技能的 `instruction` 正文不带版本(纯 markdown,不能注 frontmatter 污染注入正文),`openfilm:skills:install` 改为同时写 `film-agent-home/skills/<净化名>/tintin-server-skill.json` `{version, installed_at}`;账本是唯一版本事实源,与封面 `skill.json` 同款 sidecar 形态(SKILL.md 扫描方只认 SKILL.md,多文件无扰);
- **清单判定(main-hook.ts skills-list)**:服务端行带 `installedVersion`(读账本)与 `update`(=`serverSkillVersionNewer(服务行 version, 账本 version)`);比较口径=封面同款(分段数值/缺段=0/容忍 v 前缀/任一端缺失坏值不误报);**账本前旧安装退内容比对兜底**(2026-11-12 用户报障「为什么没有显示更新」实证: 9 装里 6 个服务端已改全是旧装, 版本账本判不出)——无账本时本机 SKILL.md 与服务端 `instruction` 逐字比对: 一致=视为与服务端同版(已装版本显示服务端版), 不一致=`update:true`; 服务端行无 instruction 不判(不误报), 本机无 SKILL.md 不判; 有账本只走版本比较(装时账本与正文同写, 不做双真源);
- **更新=重装覆盖**:`openfilm:skills:install` 本就 `mkdirSync+writeFileSync` 覆盖 SKILL.md,重装即更新(账本随写);装后广播 `openfilm:skills-changed`(既有链)清单自动刷新,新会话生效(与封面/官方技能同一生效语义);
- **SkillsPane(媒体抽屉,截图表面)**:服务端行名旁挂「⟳ 有新版 vX」徽标(复用 `gallery.updateOut`);已安装按钮在有新版本时变「更新」(点击=onInstall,装后 `read()` 重拉清单徽标自消);展开详情加「已装版本」行(无账本显示 —);
- **SkillsLibrary(聊天技能弹窗)**:ServerSkill 行/卡/详情页同三件套(徽标+「更新」按钮+详情页「已装版本」行);`installServer` 成功后本地把服务端行 version 记为已装版本并清 update 标;
- **i18n ×5**:gallery 组新键 `serverUpdate`(更新/Update/更新/Actualizar/업데이트)与 `serverInstalledVersion`(已装版本/Installed version/インストール済みバージョン/Versión instalada/설치된 버전);
- **锚点 +7**(`scripts/tintin-anchors.json` 143→150):SkillsPane `installedVersion`、SkillsLibrary `installedVersion`、i18n ×5 `serverUpdate` —— vendor 升级重放清单覆盖本批面,防重放丢失;
- 验证:shell `build.mjs` 构建绿(两 .tsx 入包);插件 `tsc -p tsconfig.json` 绿;比较函数 9 用例(等版本/缺段/v 前缀/坏值/低位进位)全过;实测 `/skills` 行 `version` 在("1.0.0"/"1.0");**实测内容兜底命中**:现装 9 个里 3 个内容与服务端一致(显示已安装+服务端版)、6 个不一致(复刻视频/视频换角色/生成图片/文生视频 v1.2.2/生成音乐/文案混剪)→重载后亮「有新版」徽标+更新按钮;tsdown 重建 lib 并同步 win-unpacked `resources/app/lib`(与既有 18:26 载荷同链);check:tintin 绿(doc-sync 本节清偿)。

## 16.36 OpenFilm 0.3.1→0.3.2 升级(2026-11-12, 用户指令「更新为 0.3.2,检查以前的功能锚点,我自己定义的需要保留」)

上游 v0.3.2=758b1a38("Improve Windows project switching, project duplication and media"发布线),179 文件/6566+/1866-。程序化升级流(0.3.1 经验固化后首跑,全程零手工 diff):

- **补丁∩上游=9/26**(host.ts/ProjectView/LibraryDrawer/SkillsPane/i18n×5 被 0.3.2 动过,其余 17 个补丁文件+agent-definitions.mjs 未动=git checkout 直恢复);fetch FILES 两件(agent-definitions/openfilm-models)均未被动;
- **三方合并重放**(git merge-file: base=v0.3.1/mine=HEAD 补丁版/theirs=v0.3.2)——8 文件一次零冲突;host.ts 因 replay.txt 末行无换行被 `while read` 吞掉漏跑,**老坑二犯**(keep/replay 清单末行必须带尾换行或用 for 读),补做后零冲突;
- **pin ×2**:fetch-openfilm-shell.mjs COMMIT→758b1a38;fetch-openfilm-runtime.mjs OPENFILM_VERSION→0.3.2;vendored runtime 实测 0.3.2(tintin provider 2b 步/playwright/three.js 随 fetch 重挂);dsh-desktop-next/upstream-reference.json=deepseek-harness 线(0.2.2-rc.1)与 OpenFilm 升级无关(1105 坑不适用);
- **上游 0.3.2 实动**:SkillsPane 仅 4 行(AudioList ADD_HOVER→ADD_COLOR 重命名+类调整——ADD_HOVER 仍导出,我的补丁行无悬空引用);host.ts 5 行;ProjectView 383 行/LibraryDrawer 321 行(大改区与我的补丁区零重叠=合并零冲突的原因);i18n ×5 新键照吞;
- 验证:150 锚点全绿(merge 后一次过);shell build.mjs 一把过;bundle 204/204;i18n 双逗号扫描零命中;
- 载荷:热同步待重启(见 §16.29 口径)。

## 17. 立项:素材自动粗剪 + 剪辑辅助(2026-11-04 用户立项,未开工)

> 依据:«字节跳动 Agent 实践手册»§4.3.1 创作辅助四段形态(创意方案→素材推荐→拍摄建议→**剪辑建议**)对照——前三段我们已有且更深,第四段(有人看节奏/转场/字幕落点并给建议)完全空白;用户裁决立项补齐,并追加「根据素材自动粗剪」。源参考:[agent-practice-manual.md](agent-practice-manual.md) §4.3.1/§5.2/§8.2.3;开发标准条款:[tintin-agent-dev-standards.md](tintin-agent-dev-standards.md) T1/T2/T4/T7。**本文只立项不定实现;动代码前先过 §17.4 的验收判据与 §17.2 的 spike 门。**

### 17.1 现状盘点(为什么是缺口)

现有影片智能体是**「生成编排」型**:拆解→脚本→分镜→`create_*` 服务端生成→交付(§16 时序);素材侧已有素材抽屉(§10 在线素材+下载落项目+@引用)、项目制素材区、口播逐词时间戳(ASR provider,`mode=raw`)、剪映草稿导出链(dsh-tintin-bundle `lib/jianying/`,轨道/花字/字体/模板)。**成片进入时间线/草稿之后,智能体不再参与**——没有节奏审视、没有转场/字幕落点建议、没有「把一堆素材自动拼成一条可精剪的粗剪」的能力。用户拿到素材仍需手工完成最耗时的粗剪。

### 17.2 立项 A:根据素材自动粗剪

- **定义**:输入=项目素材(视频片段若干 + 可选口播音频/文案脚本 + 时长目标)→ 输出=一条**可继续精剪的粗剪**(素材选段、掐头去尾、按口播/脚本对齐排序、基础转场、字幕轨挂旁白)。粗剪=建议产物,不自动定稿——人审确认后才算交付(交互纪律:不自作主张)。
- **两条落地路径(spike 定夺)**:
  - **A1 剪映草稿直出**:复用既有剪映导出链,粗剪=自动生成剪映草稿工程(素材已在项目目录)。优点:链路本地已验证、不依赖壳能力;缺点:精剪离开 OpenFilm 画布。
  - **A2 OpenFilm 时间线直写**:经壳桥把粗剪时间线写进 Studio。优点:产品体验闭环;缺点:依赖官方 0.2.7 壳是否暴露时间线写面/工程文件形态——**HARD-GATE:先测壳,测不出即 A1**。
- **粗剪算法骨架(混合决策,标准 T1)**:①素材分析:黑帧/静音/过曝/抖动检测=**规则活**,本地或服务端跑,不进大模型;语义排序/选段=大模型活,走影片会话编排(旗舰模型)。②主轴对齐:有口播→按逐词时间戳排画面(ASR provider 已有);无口播→按脚本分镜+素材语义排序。③选段掐尾:每段取有效区间,默认掐首尾 0.3-0.5s。④装配:基础硬切/叠化,字幕轨挂旁白。⑤人审位:粗剪结果进确认卡,用户点头才落时间线/草稿。
- **分期**:M1 spike(双路径可行性+A2 壳能力探测,产出契约文档=T10)→ M2 口播驱动粗剪(最窄价值闭环:口播+素材→粗剪)→ M3 脚本/分镜驱动+转场/字幕轨 → M4 与仿爆款六步向导的分镜确认步打通(是否打通待裁决)。

### 17.3 立项 B:剪辑辅助回路(手册第四段落地)

- **定义**:智能体读取当前时间线/草稿状态 → 输出结构化「剪辑体检」建议卡:**节奏**(镜长分布/超长镜)、**转场缺口**(硬切连打)、**字幕覆盖缺口**(有声无字幕段)、**静音/黑场段**。只说不动手——不改时间线,用户按建议自行调整(「一键采纳」留后续期,待裁决)。
- **依赖**:与立项 A 共享同一「时间线读取面」(A1 路径读剪映草稿 JSON / A2 路径读 Studio 工程)——两立项共用 M1 spike。
- **形态**:影片会话内用户说「帮我看看这条片子」或工具卡入口 → agent 拉时间线数据 → 建议卡上屏;分析以规则统计为主(镜长/覆盖率是算术),语义判断(这条镜该不该留)才进模型。

### 17.4 验收判据(T7 口径,先立判据再写码)

- **粗剪**:给定 5 段素材+1 条口播(逐词时间戳),产出粗剪工程:口画对齐误差≤0.5s、无黑帧/静音残留段、字幕轨全覆盖口播句;同输入重复生成结果确定性(同素材同脚本=同粗剪)。
- **剪辑辅助**:含 3 类典型问题(超长镜≥5s×2、连续硬切无转场、口播句无字幕)的样片,建议卡全部命中;无问题样片零误报。
- **门禁**:实现文件过千行红线先解耦;SKILL/桥改动过会话冒烟用例(标准 T7)。

### 17.5 待裁决点

1. A1/A2 路径(M1 spike 后定,倾向 A1 先行);
2. 素材语义分析放服务端(GPU,与 comfygen 同机争抢——需排队策略)还是本地(纯规则先行,语义后补);
3. 粗剪是否接入仿爆款六步向导(分镜确认步复用);
4. 剪辑辅助的「一键采纳」是否做(涉及写时间线,交互风险高)。

## 18. 已知缺口/非目标

- 角色名册(§11)实现中;上游 feature:custom 服务作内建 provider、子树归组(远期);
- Studio 顶栏多窗口/tabs 桩(单视图壳);应用内更新走 TinTin 自身通道;
- 转写请求明细(calls)暂空(仅 ACP 事件日志);
- 剪辑辅助/自动粗剪(§17 立项)在 M1 spike 前不排产——本节所列缺口的立项化解。

## 16.37 浏览器域 1112 批:下载事件面投递+通用粘贴入口+宽度塌缩根治(2026-11-12)

- **下载进度事件架构缝隙**:`downloadEmit` 原只发宿主 harness 主窗 renderer;浏览器页是独立 renderer(内嵌 WebContentsView/独立窗),页面底栏的 `onDownloadEvent` 自上架起零事件。修=browser-service `downloadEmit` 追加 `pageHost()` 面投递(main→页面事件必须逐 renderer 投递的教训)。
- **通用粘贴入口(用户裁决「开通用粘贴入口」)**:解析卡升级「视频下载助手」全平台可见(B站页隐藏,已有助手);`routeShareText` 四路由(douyin/bilibili/generic/none)——YouTube 等走引擎 yt-dlp 模式(`probeYtdlpTitle` 预取命名),抖音走既有捕获链,B站指回助手区;引擎一套,分叉只在路由层。
- **B站助手卡宽度塌缩根治(用户问「红框怎么来的」)**:内置扩展 shadow DOM 面板→2s 提取→右栏卡片;「未知大小」=扩展 `C()` 兜底文案、「的下载地址:」=扩展标题模板尾巴(展示层剥除)。塌缩根因=**解析期 `display:none` 的 flex 列容器(#biliExtList/#dyStreams)在 none→flex 翻转后被 Chromium 钉死 auto 宽=0**(Playwright 三方复现:原节点 0px/克隆 239px/`width:100%` 修复 239px;解析期即 flex 的 #sniffList 从未塌缩)。修=三容器显式 `width:100%` + B站下载按钮独立成行(用户裁决「下载占一行」)。
- **下载栏归位右栏底部(用户裁决)**:#right 两区结构(rightScroll 滚动区+shelf 常驻底区),进度属扩展区不再横贯界面底部;全平台共享(抖音/B站/油管/网页同一条 downloads:* 总线)。
- 配套:`external-child-reaper.js` 退出整树收割(§13 净场段)、隔离契约测试 `tintin-browser-page-isolation.test.ts`(入口矩阵/通道归属/宽度规则钉死)。

## 16.38 标题条版本徽章 z 序修复+更新通道真凶 403(2026-11-13)

- **「视频剪辑/浏览器视图下点版本徽章没反应」z 序根因**:标题条(含版本徽章)是独立 chrome 层 WebContentsView(compatibility-shell 构造时第二个 addChildView);视频剪辑 studio 视图与浏览器嵌入视图(embedPageView/平台分区视图)都是进入视图时才挂载——Electron contentView 后添加者在更高 z 序。点徽章时 chrome 层其实收到点击并展开弹层(expanded→bounds 全窗),但弹层被 z 序更高的嵌入视图盖住=视觉「没反应」。嵌入 bounds 均在 36px 标题条之下(pageOffsetY 修正),标题条本身可见,只差弹层被盖。
- **修=raiseTitleBarChrome(main-hook)**:嵌入视图挂载后把 chrome 层 removeChildView+addChildView 重排回顶层,顺带 send `dsh-desktop:chrome-dismiss` 收起可能卡住的展开态(仅 z 序实际变化时发,纯重定位不打扰交互中弹层)。三个触发点:showStudio 挂载后、BROWSER_VIEW_CHANNEL open/show 返回后、browser-service `onNativeViewMounted` 钩子(新 options 字段——embed 态平台视图经 `tintin-browser-page:bounds` IPC 的 layoutBrowserWindow 挂载,不经过 BROWSER_VIEW_CHANNEL,必须由 browser-service 内部回调)。chrome 层按 URL 含 `compatibility-chrome.html` 识别(raise 时机都在首帧加载后;不加镜像文件依赖,electron-shell-generation 不动)。
- **「未能获取更新信息」真凶=GitHub API 403 限流(日志打点实锤)**:本机 PAC 把 github 流量路由到机场共享出口 IP,匿名 60/h/每 IP 被共享池耗尽(走代理实测 remaining:0,直连 58/60)。修=检查器 Atom 回退(api 失败→`releases.atom`,主站路径不走 API 限流池,同代理路径实测 200;Atom 无资产→下载端按 tag+产物名约定构造 URL,sha256 硬校验不变)+失败弹窗 detail 附传输真实报错。main-hook 本批新增 raiseTitleBarChrome 3 触发点+film-browsers 首跑下载接线,行数基线同步 1008→1047。

## 16.39 即梦登录外开通道+native-shell-channels 拆分(2026-11-19)

- **即梦设备码登录授权链接「无法打开」**:根因=Studio 视图 setWindowOpenHandler 无条件 deny——封面编辑器 iframe 里 target=_blank 的授权链接点击被吞,授权流程卡死;CLI 侧 URL 正常(1.4.21 实测)。修=新通道 `openfilm:native:open-external`(只放行 https/http,与 electron-shell-generation 外开白名单同口径)+studio-preload `openfilmNative.openExternal` 映射+封面设置弹窗材料到手即自动拉系统浏览器/anchor 点击走桥/重新打开+复制链接兜底钮;wiring spec 钉三点接线。
- **铁律 4 清偿**:main-hook.ts 是基线锁定超配文件(只减不增),open-external 入列一度越线;按「迁移是唯一合法的降行数机会」把整个 `openfilm:native:*` 文件/外开/截帧面(reveal-path/pick-folder/open-external/capture 四通道,行为逐字节等价)迁出至 `src/tintin/native-shell-channels.ts`,main-hook 1065→1023,基线同步只减。`registerNativeShellChannels({ipcMain,shell,dialog,getStudioView})` 单调用接线,capture 的 studioView 改 getter 访问。
- 配套:open-external-wiring.spec 断言随拆分改位(handler 住 native-shell-channels.ts,main-hook 只许接线不许内联)。

## 16.40 官方 OpenFilm 家 prefs 注入撤销(2026-11-19)

- **用户裁决**:TinTin 视频剪辑插件(集成)此前把官方 OpenFilm.exe 的项目目录(prefs.json `projectsFolder`)指向 TinTin 工作区(2026-10-18 裁决的播种功能),经审查定性为对官方程序配置的实质污染——官方程序默认项目位置被静默改写,recent 列表随之全是 TinTin 工作区项目。
- **修=①撤销**:`library-sync.js` 新增 `restoreOpenfilmLibraryPrefs`(幂等外科手术:注入态=删 `projectsFolder`+`tintinProjectsFolder` 两键恢复 OpenFilm 默认(Windows `~/Videos/OpenFilm/Projects`);用户自选目录=只删标记键保留自选;无标记=不动),宿主 openfilm 插件启动时对官方家执行。**②不再写**:plugin.js 的双腿 library 循环拆除——官方家腿从 `syncOpenfilmLibrary` 改为恢复调用,隔离 Studio 家(`.dsh-tintin/openfilm-studio`)的播种保留(TinTin 自家 prefs,无污染)。
- **保持不变**:providers.json 的 TinTin 服务播种(1113 一等服务设计,后续裁决另议);官方家 prefs 的用户自选目录受保护。
- 配套:restore 三态测试(absent/restored/released),tintin-openfilm 36/36 绿。

## 16.41 OpenFilm 0.3.2→0.4.0 升级:技能迁社区+壳桥重做(2026-11-19 用户裁决)

- **裁决**:上游 D:\Project\openfilm 已更 0.4.0,集成版本随升;技能管理转到 0.4 新社区界面(Community);保留=服务端技能/会话产品注入/在线素材/默认智能体(TinTin智能体)。
- **升级流**:pin ×2(shell COMMIT→715c3a6=Version packages 0.4.0 /runtime OPENFILM_VERSION→0.4.0)+fetch:openfilm(runtime npm 0.4.0,tintin provider 2b 步自动重挂)+fetch-openfilm-shell(清树重 vendor,新增 shared 树)+补丁重放=直恢复 6(BrandLogo×2/CustomServices/prompt-text/PromptPill/index.ts)+git merge-file 三方合并 18(0 冲突 16+手解 2:ProjectView 4 块/LibraryDrawer 3 块,全取 theirs——0.4 把弹层 portal 化重构,旧 0.2.7 弹窗分支退役)。
- **技能→社区界面(0.4 重构核心)**:上游删 SkillsPane/SkillsLibrary/SkillsDialog,技能进 Community(PluginsPane/PluginsWindow/SkillPage)。TinTin 服务端技能组迁移=新文件 `TinTinServerSkills.tsx`(useServerSkills hook+ServerLine 1:1 移植:装/删/「有新版」徽标/行内详情,数据=openfilmNative.skills.list 原桥,openfilm:skills-changed 监听刷新)+PluginsPane Mine 页挂独立 Shelf(hook 挂组件顶部——React#300 教训)+lucide Server 图标导入。聊天注入按钮(tintin-products)经 `requestShowSkills()` 改发 `show-examples{kind:'skill'}` 开 Community(与官方 openfilm:// 深链同命令面);0.2.7 弹窗接线(show-skills 命令/ProjectView 分支)退役。
- **壳桥 bridge.ts 0.4 重做**(官方 bridge 为基底):布局新面=workspaceBounds/setBounds/setPlacement/side+libraryDock('chat'=库面板盖聊天列,2026-11-07 默认展开裁决延续)/assets.beside/overlay 信号;新命令=node/show-file/voice→settings;unrefer/onUnrefer/onOpenLink(takeLink 可选守卫);TinTin 保留=name TinTin/update 恒 off/tabs 桩/影片目录跟随(tintinFilmDir 按路径匹配,嵌入页 /open 无 /projects 路由,place() 路由守卫拆除)/products 桥(search limit 200+texts 直取详情)/skills 包装(菜单只列已装服务端技能)。
- **studio-preload**:connectors 空实现(0.4 新面:集成智能体走 DSH ACP 不经连接器,空列表+如实报错,连接器面板空态不炸)。
- **在线素材缝 0.4 重放**(用户裁决「素材里在线素材要保留」):LibraryDrawer 三落点——state/effect(cat 声明后,TDZ 教训)+媒体轨道收藏行后「在线素材」行(RAIL_BOX 按钮形态)+内容区 cat==='media' 前置挂载容器(0.3 同款语义:点其它 rail 行不自动收回,类别切换卸载)。
- **agent-definitions**:tintin-agent(TinTin智能体)行重放回 0.4 上游版(两副本:openfilm-shell/src+tintin-resources/src 同步);0.4 上游未动该文件其余行=直恢复。
- **锚表 150→148**:删 0.4 退役项(SkillsDialog/SkillsLibrary/SkillsPane 文件锚+show-skills 命令接线×2),增 0.4 新锚 ×6(TinTinServerSkills hook/PluginsPane 挂载/在线素材缝 0.4/bridge requestShowSkills+libraryDock/connectors 空实现)。
- **壳依赖**:package.json 增 26(0.4 新依赖:@tiptap 全家 3.32.0/@mediapipe tasks-vision/onnxruntime-web/tailwindcss 4/vite 7 等,对齐官方 packages/openfilm 声明)。
- 生效需重打包;实机 CDP 验证待做。
- **§16.42 社区界面两处收敛(2026-11-19 用户裁决)**:①composer 工具条注入的「技能库」FAB 删除——0.4 官方 Community 按钮(App.tsx `showExamples{kind:'plugins'}` Shapes 图标)与注入按钮(requestShowSkills=`show-examples{kind:'skill'}` Blocks 图标)开同一个 Community 窗口,保留官方一个入口;requestShowSkills 桥 API 保留(takeLink 深链路径仍用)。②Community 技能页(kind:'skills' Discover)顶部加 TinTin 服务端技能组——与 Mine 页同款 ServerLine 行(装/删/「有新版」徽标/行内详情,hook=useServerSkills 已在组件顶部),搜索按名字/描述过滤;装上的服务端技能进本机技能目录,@ 引用/使用走技能语义不变。壳 dist 经 prepare:openfilm-shell 重叠到 vendored editor dist,重启/新会话生效。
- **§16.42 追记(2026-11-20 报障「技能页显示错乱」)**: 双重渲染修复——ServerLine 本身就是完整一行(icon+标题+描述+按钮),0.4 迁移时错误套了 GroupList(GroupItem.control 又渲染一遍整行=行内嵌套/双图标),Mine 页与技能页两处同错;修=Shelf 直排 ServerLine(0.3 SkillsPane 原版形态,不套 GroupList)+五语言补缺 key `gallery.serverInstalled`(已装态按钮文案此前显示原始 key 串)。壳 dist 重编,已热同步 0107 归档/1834 归档/AppData 安装版,重启视频剪辑生效。
- **§16.42 追记二(2026-11-20 报障「编辑器程序没有启动」Failed to resolve module specifier openfilm/workbench/edit)**: 根因=0.4 插件面板架构(plugins/<id>/ui.js 服务端原样伺服,裸 specifier 指名 workbench,页面 import map 映射到构建产物)的**壳构建接线漏移植**——官方桌面壳 apps/desktop/shell/vite.config.ts 三处(workbenches.ts 助手 import/workbenchImportMap() 插件/rollup 多入口+preserveEntrySignatures),0.4 升级 vendor 了助手文件 workbenches.ts 但本壳 vite.config.ts 没接。修=三处接线移植,产物新增 workbench-edit/canvas/screening 三入口 chunk+index.html importmap。壳 dist 重编热同步三份载荷,重启视频剪辑生效。
- **§16.42 追记三(2026-11-20)**: browser-page-preload 增 `openDownloadsDir()` 桥面（顶栏 ⬇ 点击=资源管理器打开下载目录 materials；IPC=新通道 browser:openDownloadsDir,handler 拆出 downloads-dir.ts 铁律 4）。浏览器域详记 docs/tintin-browser-port.md。
- **§16.42 追记五(2026-11-20 权限面升级=per-origin 询问+记忆)**: permissions.ts 升级——ALLOW 表(flushscreen 等)直接放行；ASKABLE 表(notifications/geolocation/media 采集/midi/display-capture/sensors/backgroundSync)弹宿主对话框询问(pending 同 origin+permission 去重归队)，选择记入 settings.json permissions 字段(origin→permission→allow|deny)；表外未知权限直接拒绝。settings-store 增 permissionsList/permissionSet/permissionsReset 三通道+getPermissions/setPermission 返回面；设置页「网站权限」区列出记忆表逐条移除(移除后同站再请求重新询问)。browser-page-preload 增 permissionsList/permissionsReset 桥。doc-sync=本文件+tintin-browser-port.md 双记。
- **§16.42 追记四(2026-11-20 浏览器壳层欠账批 3/4/5)**: browser-page-preload 增下载管理历史四通道（downloadsHistoryAdd/History/HistoryRemove/HistoryClear→browser:downloadsHistory*，存储 userData/tintin/browser/downloads-history.json 上限 500）；browser-service 增 sessionFile/sessionRestore/onActiveTitle 注入（会话持久化 session.json+主窗任务栏标题跟随活跃 tab）。浏览器域详记 docs/tintin-browser-port.md。
- **§16.42 追记六(2026-11-20 提取字幕批)**: browser-page-preload 增 `extractSubtitle` 桥（通道 browser:extractSubtitle，handler 拆 subtitle-extract.ts 铁律 4）；页面下载栏 done 行+B站助手双流卡加「提取字幕」按钮（B站双流传 audioUrl 先下载音频再转写）。浏览器域详记 docs/tintin-browser-port.md。
- **§16.43 智能体分链路由(2026-11-23 用户裁决「DeepSeek Harness=客户端配置的模型;TinTin智能体=服务端模型」)**: 影片/封面两工作台的智能体补丁此前把 acp 的 provider/model 一律改写到 tintin-server——DeepSeek Harness 的模型清单因此变成服务端 /v1/models(含 qwen),与 TinTin智能体完全一样(用户报障「选择的智能体和对应的模型不对」)。修=film-acp.ts filmAgentPatchText 增 route 维度——deepseek 角色补丁**不再写 llm-pi-ai/acp 两段模型路由**(dsh acp 默认 provider=deepseek-official=客户端「设置→模型」配置原样生效),TinTin智能体维持服务端路由(/v1/models 实拉清单,原生名;影片侧为静态 FILM_TINTIN_AGENT_MODELS);服务端 MCP 工具行(mcp-tintin-server)两角色都保留——编导调 create_* 生成与模型路由无关。随链配套:①syncDeepseekCredential——客户端托管 DeepSeek 密钥(Models 页写进主 home .credentials.yaml)随启动合并进智能体隔离 home(实现=dsh-tintin-shared/lib/credentials-merge.js 文本级块替换,零依赖;shared+cover 两消费者);②main-hook 名册 TinTin智能体行摘除 1101「观察期禁用」标记(视频剪辑聊天智能体选择器两行都可选);③封面侧 cover-acp-bridge.js 同款路由分链+摘除 startSession 归一化(此前恒 deepseek)+1030 首模型品牌化「TinTin智能体」退役(1123 裁决=服务端清单原生名);④聊天 UI 模型选项按供应商分组的摊平修复同批(详见会话记录:ACP model-control 顶层条目={group,name,options[叶]},聊天端按旧平铺读=模型行裸 JSON+组名当模型)。**已知边界:DeepSeek Harness 链路需要 DeepSeek 凭据(设置→模型填 API 密钥,或 DEEPSEEK_API_KEY 环境)——未配置时 dsh 报 no API key for provider route "deepseek-official",TinTin智能体不受影响**;客户端侧 Models 页自定义目录行暂不复制进智能体补丁(智能体=dsh 适配器默认目录),待实际使用后再议。film-acp.e2e.local 实机轮次改走 tintin-agent(服务端链),deepseek 实机例挂 DEEPSEEK_API_KEY 门控。测试=film-acp.spec 13/13(含分链/凭据同步新例)+dsh-tintin-shared credentials-merge 4 例+封面 cover-agent-routing 4 例。
- **§16.44 智能体×模型链路按上游重做(2026-11-24 用户裁决「检查原来 openfilm 的默认处理,再加自定义的 TinTin智能体」;取代 §16.43 的凭据拷贝方案)**: 读上游 D:/Project/openfilm(钉 715c3a6)—— apps/desktop/src/agents.mjs 把 DeepSeek Harness 当「用户自己的 dsh」拉起:`dsh --profile acp`、**不带补丁、用用户自己的 home**(注释原文:用户在它的桌面应用里登录自己的 DeepSeek 账号,或设置 DEEPSEEK_API_KEY),模型清单=该会话自己报的 configOptions(agent-catalogs.mjs 后台静默会话缓存成 catalog 给聊天菜单),没有第二套来源。§16.43 让 DeepSeek Harness 继续跑隔离 home 再把客户端凭据/配置拷进去,前提就偏了。**改法(封面 cover-acp-bridge.js 与影片 film-acp.ts 同构)**:①DeepSeek Harness 的 `DSH_HOME=客户端 home`(模型/凭据/账号原样可用,不做任何拷贝;credentials-merge 模块删除),补丁不改写模型路由,只做三件事——默认模型跟随客户端(`readClientDeepseekConfig`:客户端保存的 agent-default-model,没保存过=dsh 自身默认 deepseek-flash。acp-app 包给 ACP 钉的旧 id deepseek-v4-flash 不在 dsh 官方模型目录里,且与 TinTin 服务端清单首个同名=两个智能体模型行文字完全一样,用户看不出切换)、客户端「设置→模型」自定义过目录则把 `llm-deepseek` 行原文并入(2026-11-23 裁决②)、技能目录与会话目录经 dsh 插件配置项(`skill-filesystem.customSkillDirs` / `session-persistence-jsonl.root`)指回原来的隔离目录(不写进客户端技能库与会话列表,旧会话路径不变照常续接);②TinTin 智能体(自定义)= dsh + TinTin 服务端路由,独立 home;**影片侧模型清单从写死的一条(显示名品牌化「TinTin智能体」,悬浮只有一项看不到模型)改为 GET /v1/models 实拉、原生名**(`fetchFilmServerModels`,与封面同接口;失败回落兜底清单)。③**dsh 首次物化时序**:dsh 第一次在某个 home 跑 acp profile 会物化 profiles/acp/,**就是这一次启动** DeepSeek 官方路由的模型发现跑在凭据服务就绪之前(dsh 内部:llm-deepseek 可选注入 ctx.get('credentials')),清单只剩默认一个;同 home 第二次起即报全(实测:全新 home 4 连拉起 #1=1 个、#2/#3/#5=完整目录;先无密钥物化一次再放密钥,一次即全)。dsh 子模块只读不改,消费方在 home 未物化时先做一次丢弃式预热启动(`dsh-tintin-shared/lib/dsh-acp-home.js acpProfileMaterialized`,每 home 一次)。**实测挖出的三个老 bug 一并修**:(a)**两工作台的 session/resume 续接丢 id**——dsh 的 resumeSession 只返回 `{ configOptions }`、不回 sessionId(harness acp index.ts),两桥却无条件 `sessionId = resumed.sessionId` → 续接「成功」却把 id 记成 undefined:setOption 判「会话未启动」切不了模型、内存会话表被写坏、聊天侧拿到空 id 判「未续接」;修=回包没给新 id 就沿用请求的 id(实测:切走再切回续接同一会话,续接后模型行仍是切过的 v4-pro,可再切)。(b)**封面挂起池只按项目目录存**——A 项目用 DeepSeek Harness → 切 B 项目(A 挂起)→ 回 A 时选的是 TinTin 智能体,池里却把 A 的 DeepSeek Harness 会话恢复出来,消息发到另一条模型链路;修=池键 (智能体, 项目目录)。(c)**封面切换竞态**——同一 cwd 复用同一 state,旧子进程被杀后的 exit 事件晚于新子进程 spawn 才到,旧回调把 conn 置空 → 新会话握手被判「握手前退出」,重试又被下一个旧回调打断(§16.43 让 DeepSeek Harness 分支去掉网络等待后必现);修=退出/失败回调按子进程身份守卫。**实测(真实 dsh + 真实服务端,.tmp/agent-route-probe.mjs 与 .tmp/agent-route-probe-film.spec.ts,临时 channelHome)**:客户端现状(无 DeepSeek 密钥)——DeepSeek Harness 模型行 `deepseek-flash`+思考强度(dsh 官方适配器 credential-gated:有密钥才列目录),TinTin 智能体 `deepseek-v4-flash`+三条服务端清单;已配密钥+自定义目录——DeepSeek Harness 模型行=客户端默认 DeepSeek-V4-Pro,清单=客户端目录(DeepSeek-V4.1-Flash|DeepSeek-V4-Pro);切换序列 4 连不崩;TinTin 智能体切 v4-pro 后真发一轮,会话日志全部 `tintin-server/deepseek-v4-pro`(封面 6 条、影片累计 10 条);DeepSeek Harness 跑在客户端 home 时客户端会话库/技能库均未被写;TinTin 智能体拿到 DeepSeek Harness 的会话 id 也不会接错链路。测试=film-acp.spec 14(含「兜底默认模型=harness base 包 agent-default-model」契约,dsh 换默认值先红)+cover-agent-routing 11(补丁文本+桥结构契约)+shared 23;封面套件 207 过;typecheck 零新增;check:tintin 绿。**已知边界如实**:DeepSeek Harness 要能出话,客户端得有自己的 DeepSeek 凭据(设置→模型填 API 密钥,存进客户端 home 的 .credentials.yaml refs 段;或环境变量 DEEPSEEK_API_KEY)——没配时 dsh 报 no API key for provider route "deepseek-official",TinTin 智能体不受影响。**顺带发现未修(既有,不在本批)**:film-model-calls.ts 的 findSessionLog 找 `session-<id>/` 目录,而 dsh 实际落盘是 `sessions/<项目键>/<sessionId>/session.v4.jsonl.zstd`(无 session- 前缀)→ 影片的模型请求明细日志(.film/logs/*.model.jsonl)一直没写出。
- **§16.45 封面素材删除=引用同步清零(2026-11-24 用户裁决「删除就是删除了,图层里不应有残留」,推翻 2026-11-12 的「引用图层随渲染如实报缺」)**: `delete-asset` 删文件后同步清**当前项目** `cover.props.json`——移除引用该素材的 customLayers(连同 layerOrder/hiddenLayers/layerNames 痕迹),image/bgImage 槽位引用清空;rev 单调 +1、origin=agent(编辑器 2s 轮询回流即采纳),无可清引用则不动记录;他项目 cover.props.json 不动(保留原三写位扫描语义:无任何他项目引用才清 public/ 三写位)。编辑器 panels.tsx 删除成功后本地 store 同步 removeCustomLayers/setProp('')=画布立即生效不闪缺图占位;提示文案如实报「同步移除 N 个引用图层/清空槽位/素材位保留」。测试=tintin-cover-acp 22(+2:引用清理 rev 7→8 断言、他项目记录不动)。**行数门禁拆分连锁(铁律 4)**: cover-plugin-route.js 1033>1000 → 素材出入库路由族(upload-image/upload-url/delete-asset)拆 `lib/cover-asset-routes.js`(registerCoverAssetRoutes,对齐 photocraft/acp-routes 先例),主文件 1033→819;锚点 upload-image 随迁 cover-asset-routes.js(tintin-anchors.json);新增 lib/cover-acp-bridge.d.ts(类型声明先例,清 2 处既有 TS7016);cover 套件 209 过、check:tintin/line-gate/anchors 全绿、typecheck 零新增红。
- **§16.46 残留根治=缺失引用自愈+组内不设默认图层(2026-11-24 用户两裁决「已经删除了为什么还在图层上」「每个组不需要有默认的图层,所有图层可自由删除」)**: 实机复盘(用户真实项目 2026-11-12-110521)=matting 文件已删但 props.image/environment 仍引用、记录 origin=editor 且无 rev——删除发生在旧包(1048,清理代码未在),重启后编辑器加载的就是脏记录;且旧清理只盖 image/bgImage,盖不住 environment(环绕图)等其他模板图片槽。**修三处**:①**GET /acp/props 缺失引用自愈**(编辑器 2s 轮询点;cover-asset.js purgeMissingAssetRefs:模板图片槽位(environment/product,键单由模板图层定义给)+customLayers 引用了磁盘上已不存在的本地素材名(ASSET_NAME_RE 排除 URL/路径)→清引用+rev+1+origin=agent——任何删除路径(含资源管理器手删)都兜住,回包对象同步 origin(编辑器只采纳 origin=agent 的回包);POST 乐观锁拦住编辑器陈旧快照回写);②**delete-asset 槽位枚举改模板全枚举**(clearAssetReferences;文件已缺不再 500=幂等清理,回 alreadyGone);③**图层面板阶段3**(layer-rows.ts/layers-panel.tsx):空内容槽位不再渲染「默认图层」行(组=仅组头,拖素材到组头填充),有内容的内容行右键删除——图片/文本槽位=清空值,装饰图形=移除即隐藏(组头眼睛可恢复);行文案去「默认图层 ·」前缀只显内容;panels.tsx 删除后本地同步同样改模板全枚举。测试=cover 套件 212 过(+3:environment 槽+幂等删除/GET 自愈/行模型阶段3 三例)+typecheck 净清 2(cover-acp-bridge.d.ts 补 steer/subscribe never 形)+check:tintin/lint 绿。**热刷 1148(用户在跑)+2353 双归档**(lib 五文件+editor-CChw0wXA;归档内真载入探针 .tmp/heal-del-probe.mjs:69 路由/脏记录自愈 rev 9→10 origin=agent 缺失引用全清在盘引用保留/缺文件删除 200 幂等全过);**lib 改动需重启生效——重启后 2s 内你现有脏记录自动清干净**。doc §16.45=删除清理+cover-asset-routes 拆分(1033→819)。
- **§16.47 TinTin智能体行补客户端图标(2026-11-24 用户报障「封面制作和视频剪辑的智能体选择里 TinTin智能体前面缺少图标,应该和客户端使用相同的图标」)**: 聊天弹层图标链=ModelPopover ChatAgentIcon→AgentIcons(PATHS 固定 lobe SVG 表,按 agent id 查)——tintin-agent 不在表里=行首空白(TurnLog/ProjectConversation 本就有 BrandLogo 兜底,唯独 ChatAgentIcon 末尾裸 `<AgentIcon id>` 未知 id 渲染空)。修=①ChatAgentIcon:`tintin-agent` 与 `openfilm` 同路走 BrandLogo(1030 起它的图形就是客户端应用图标的 data-URI 内嵌,正合「和客户端相同的图标」),未知 id 一律回 BrandLogo 兜底不留空白;②desktop-bridge LocalAgentId 联合补 `tintin-agent`(运行时名册一直带着它走,纯类型欠账)。封面 chat(chat-shell/build.mjs)与影片 shell(openfilm-shell/build.mjs)同源同修。测试=套件 212 过/check:tintin 绿;双 shell 重编热刷 1148+2353 四落点(chat dist+film 两副本,新 chunk cover-chat-Be-8HDvF/main-DFW-5fcV,html 已指新 chunk、旧 chunk 残渣清零,bundle 内 `t==="openfilm"||t==="tintin-agent"` 映射实证)。待用户:重启客户端(渲染层 iframe 重开即生效,主链重启一并)。
- **§16.48 会话/画面分割线恢复可拖(2026-11-24 用户报障「集成的视频剪辑会话和画面之间没有分割线,不可拖动;原 openfilm 可以」,对照 D:/Project/openfilm 指令核查)**: 按上游逐层对账——机制全链都在:chat Divider.tsx(9px col-resize 把手,拖动调 desktop.setChatWidth)→openfilmDesktop 注入→壳 bridge.ts setChatWidth(夹 min..800,done 落 saveLayout)全部齐备;**真根因=vendor 跟线时 shell.css 丢了上游 19-30 行整段**:`.workspace-chat-divider{right:-5px}`(把手定位到缝上,缺了=绝对定位落 auto 位置即列左上角,看不见也拖不着)+`[data-workspace-bounds]` 显隐规则+`:not([data-workspace-bounds])[data-side=left]` 的 1px `border-right` 分界线;且我们 place() 拆路由判定时连上游的 `column.dataset.side`/`data-workspace-bounds` 两行也一并丢了(CSS 规则挂在这些属性上)。修=shell.css 按上游原文补回整段+bridge place() 补两行属性(上游保真;Studio 自定义工作区模式经 setBounds 报 bounds 时把手隐藏=上游原设计,默认模式缝线+把手可见可拖)。film shell 重编热刷 1148+2353 四副本(main-B57b9nzw/main-CrHECg-q,旧 chunk 清零,css 内 right:-5px/border-right 规则实证)。封面右栏会话=TinTin 自有形态(编辑器 React 内嵌 iframe),上游无对应物,本轮不动待裁决。待用户:重启客户端验收拖动。
- **§16.49 在线素材下载失败后素材界面卡死(2026-11-24 用户报障「点下载失败,切换别的素材切换失败,素材界面无法使用」)**: 链路=影片库面板「在线素材」(LibraryDrawer 经 window.tintinOnlineLibrary 挂 tintin-library.ts UI)→openfilmNative.library(list/download)→主进程代理(main-hook openfilm:library:*)→服务端 /material/*。**卡死根因=两处裸奔**:①主进程 `library.list` 的 fetch 无超时——服务端挂起=IPC Promise 永不 resolve=渲染层 busy 布尔锁永真=切 tab/搜索/加载更多全部早退死;②客户端 load() 只认 busy 锁,重置类加载也无法取代在途请求。**下载失败本身**有错误文案透传(status 行如实显示服务端错误),但下载走 arrayBuffer 全量进内存,大视频素材有内存尖峰风险。修三处:①主进程 list fetch 加 `AbortSignal.timeout(15s)`;②download 改流式落盘(`pipeline(Readable.fromWeb, createWriteStream)`)+头部 20s 超时+无正文守卫;③tintin-library.ts busy 换代令牌(切 tab/搜索发新令牌取代在途请求,陈旧回包丢弃,busy 只由当前代释放)+调用 20s/180s 超时兜底(IPC 挂死界面也保持可用)。**下载失败的具体原因在状态栏原文——服务端侧 /material/serve 为何失败需按用户下次报障的原文定位(素材列表/缩略图当时正常=服务端可达,失败在 serve 端点)**。film shell 重编(main-B9XQxrXV)+lib 重编热刷 1148+2353(lib 落点=resources/app/lib 宿主包根,非 node_modules)。**铁律 4 拆分**: main-hook.ts 加超时后 1030>1023 门红 → 在线素材代理族(openfilm:library:list/download 两 handler)整体迁出 `src/tintin/library-proxy.ts`(registerLibraryProxy,对齐 1119 迁出先例),main-hook 1030→967 只减;锚点 openfilm:library:list 随迁;**TDZ 坑=调用行 registerLibraryProxy({tinServerUrl}) 原位引用了同函数后文(630 行)才定义的 const——传函数引用也是读取绑定,挪到定义后**。typecheck 0 红/check:tintin 绿(146 锚/85 文档)。**16:12 用户打包挂在 3/7 门禁 verify-desktop-variants:`beta≠tintin src/tintin/library-proxy.ts exists only in the right edition`——拆分连锁第三登记(变体白名单)漏了,补 scripts/verify-desktop-variants.mjs allowedTintinAdditions 登记后本机三件套(stage/check:tintin/variants)全绿;教训=拆完必须本机把打包链 3/7 的三道门全跑一遍再交棒**。待用户重启验收;若下载仍失败,状态栏原文即服务端侧病根。
- **§16.50 影片素材侧栏:在线素材双选中+移到最后(2026-11-24 用户报障「切换有问题,两个一起在选中的状态」「把在线素材放到最后」)**: 根因=1107 加的「在线素材」入口与侧栏选中态互不感知——点它置 tintinOnline=true 但原行(lineOn/railPick 的 on)保持高亮=两行同时亮;点任何常规行也不关在线面板(内容条件 `cat===media && tintinOnline` 恒真)=切换目标被盖住。修=互斥三处:pickLine/pickGroup 先 `setTintinOnline(false)`(任何常规行/组选中即离在线面板),lineOn 与 railPick 的 on 加 `!tintinOnline &&`(在线面板打开时常规行全不亮);入口按钮移到侧栏最后(社区之后,2026-11-24 裁决)。film shell 重编(main-CYzP5FQa/top-bar-BgA8gfyB 新哈希)热刷 1148+2353 四副本,旧 chunk 清零;check:tintin/variants 绿。待用户重启验收。
- **§16.51 选择产品:注入点回归光标+注入期错误归属(2026-11-24 用户报障「确认后播放上下文应在光标插入点,不是最前面」+面板报「产品资料获取失败:hide is not defined」)**: 注入逻辑重构——**优先用编辑器当前实时选区**(Lexical 失焦保留选区=用户光标就在插入点),记忆克隆只作无实时选区时的兜底且 try 包住(旧实现克隆优先,克隆过期=内容已变时落到文档开头=用户看到的「最前面」);rowOf 拆开归因:资料获取与注入分两个 try,服务端 {error} 信封显式抛出,注入期异常状态栏附 3 行栈(下次 hide 类错误可直接定位出处)。**hide is not defined 本体排查**: 全部现行产物(src/双归档 lib/chunks)均无裸 hide 标识符,服务端 search/detail 端点真探针 200 正常——疑似旧构建瞬态,新包重启后若再现,状态栏会带栈。film shell 重编(main-CfP85WPB)热刷 1148+2353 四副本;check:tintin/variants 绿。待用户重启验收。
- **§16.52 会话成本治理:等待纪律写进影片双智能体系统指令(2026-11-24 用户报障「发个会话等执行结果花了 ¥2.08,应该 0.01 量级」)**: 计费机制=按 token 不按时间;真数据(会话日志实测)=**149 步模型请求**(turn1=64/turn2=26/turn3=14/turn4=45),其中 Start-Sleep 45 轮询 ~40 次——每次醒来都重发全部累计上下文(工具结果累计 300KB),轮询等待步占总步 1/4、浪费占比过半。修=等待纪律写进 FILM_AGENT_WORK_RULES(编导)+FILM_TINTIN_AGENT_PERSONA(编排)两条 system-prompt(2b/1b 条):等待异步任务**严禁反复 Start-Sleep 短轮询**,必须单条 pwsh 命令内嵌轮询循环(do/curl/20s 间隔)一次等到终态(上限 8 分钟),超时返回当前状态结束本轮——同样流程从 ~40 步压到 2-3 步;**附服务端技能措辞待转发**(§16.49 的「首次 analyze 卡 analyzing 需取消重提」同属服务端)。film-acp.spec 14 过(全量 23 红=既有包装/平台漂移集合);lib 重编热刷 1148+2353(等待纪律 ×2 实证);check:tintin/variants 绿。待用户重启验收下一轮技能流程的步数与账单。
- **§16.53 影片聊天媒体产物可看可存(2026-11-24 用户报障「返回的视频/图片/音频无法查看,也无法下载引用到剪辑里」)**: 聊天回复下的变更文件行(FileChangesList)只渲染文本 hunks——二进制产物(mp4/png/wav)无 hunks=纯展示行,点不动存不了。修三层:①主进程 native-shell-channels.ts 补两通道 `project-file-read`(项目目录内+扩展白名单+64MB,base64 回页)/`project-file-save-as`(系统另存对话框+copyFileSync),路径守卫=必须落在影片项目目录内;②studio-preload 暴露 `openfilmNative.projectFile.{read,saveAs}`;③FileChangesList 媒体行(视频/图片/音频)渲染 预览+下载到电脑 两钮——预览=遮罩播放器(video/audio/img),封面聊天页无此桥=按钮不渲染(天然隔离)。**踩坑=lib 热刷此前只同步 *.js,preload 产物是 *.cjs——本次改 preload 后补齐 .cjs 同步(此前 .cjs 从未被改过故无事故,以后 preload 变更必须带 .cjs)**。film shell 重编(main-CfP85WPB 后继)+lib 重编热刷 1148+2353(preload/main/chat chunk 三处实证);check:tintin/variants 绿;全量 25 红=既有包装/平台漂移集合(film-acp.spec 14 过)。引用到剪辑=产物已落项目 assets/tintin/,媒体面板「导入」可见可拖(既有路径);待用户重启验收。
- **§16.54 等待纪律对齐服务端 SSE 终态推送(服务端四批 665bf4be..91cb3fc6 已推送:仿视频生成修复/analyze 入队竞态/逐镜并行+SSE 端点+SKILL 轮询纪律)**: 服务端新增 `/tasks/unified/{id}/events`(SSE,流结束=任务终态)——客户端等待纪律同步升级为 **SSE 首选**(WORK_RULES 2b 与 TINTIN_PERSONA 1b 同步改):单条 pwsh `curl.exe -N -sS "<服务端>/tasks/unified/<task_id>/events"` 挂到终态(视频/数字人可挂满 30 分钟预算,一步),旧服务端无端点(404)回落单条命令内嵌轮询(上限 8 分钟),两条路都超时=返回状态结束本轮。**等待步账单模型:旧 sleep 轮询 ~40 步 → 内嵌循环 2-3 步 → SSE 1 步**。film-acp.spec 14 过;lib 重编热刷 1148+2353(SSE 纪律 ×2 实证);check:tintin/variants 绿。生效对齐=服务端四批「下次重启生效」,客户端 lib 同为重启生效——**两端一起重启后,下一条视频换角色请求即走 SSE 单步等待**。
- **§16.55 新设备即梦 CLI 首跑自愈装配(2026-11-24 用户报障「安装包装到新设备没有即梦 CLI」)**: 排查=包按「可下载件不入包」先例(同 playwright/yt-dlp)不带 CLI;`resolveDreaminaBin` 查 TINTIN_DREAMINA_BIN→`%USERPROFILE%in\dreamina.exe`(官方 Windows 默认安装位)→PATH,新设备三处皆空=即梦功能全灭;**官方安装器实测**(jimeng.jianying.com/cli 脚本逐行)=二进制源 `lf3-static.bytednsdoc.com/.../dreamina_cli_{platform}_{arch}.exe`(win/darwin/linux 五变体)、SKILL.md/version.json 同源、落位 `<home>/bin` + `~/.dreamina_cli/`。修=dsh-tintin-shared/lib/dreamina.js 新增 `ensureDreaminaCli`(官方源同源同位装配三件+win 用户 PATH 持久化(官方脚本同款 powershell,失败不阻断)+并发去重 `ensureDreaminaCliOnce`)+触发三点:即梦路由入口(dreamina:status/login-start 等,检测=官方三落位皆空)/cover-background 生成探针(缺→装配→再探)/cover-acp-bridge 附录文案改「首次使用自动装配,无需手动安装」。测试=shared 新增 dreamina-provision 4 例(装配三件/幂等跳过/HTTP 失败不留半截/并发去重),shared 27/27;cover 套件 212 过;check:tintin/variants 绿。**坑=mkdirSync 父目录用 split('/') 求=Windows 反斜杠路径下空串,测试红才抓到,改 dirname**。热刷=现存全部 5 归档(1148/1615/1926/1939/1950;2353 已被用户重打包清理)三件齐(SSE 纪律/provision/媒体通道)。待用户在新设备重启验收:即梦设置页登录卡即自动装配→设备码登录。
- **§16.56 交付/热刷机械门+铁律 20(2026-11-24 用户怒问「每次打包都出现遗漏,到底有没有好的规则」)**: 今晚遗漏分类复盘=①流程类(变体白名单漏登/preload .cjs 漏同步)——核对靠记忆手拼 cp、门禁挑着跑;②集成类(CLI 装配/媒体预览/分割线)——单测+门禁全绿但真实使用才暴露。**修=两把机械锁**:`scripts/check-handoff.mjs`(yarn check:handoff)=五道门一次跑完——cover 载荷新鲜/verify-tintin-gate/verify-desktop-variants/**preload↔main 通道对账**(扫 studio-preload 全部 invoke vs src/tintin 全部 ipcMain.handle,双向)/外部工具解析器装配审计(RESOLVER_TABLE 登记 resolve*Bin 必须有配对 ensure* 装配函数;全库扫描未登记即红);`scripts/hot-sync-archives.mjs`(yarn hot-sync:archives / --verify)=六个登记面机械覆盖全部现存归档(宿主 lib js+cjs/shared lib/cover lib/editor dist/chat dist/film shell 两副本),**禁手拼 cp**。首跑即抓两件:通道扫描文件清单写死(拆分自动失覆盖→改扫全目录)、verify 抓到 chat/film dist 真漂移(工作区新于归档,写入模式收齐)。**铁律 20 立法**(交付宣称前必跑 check:handoff;热刷必走 hot-sync:archives 禁手拼 cp;新增 tintin-only 文件必登记变体白名单;新增外部工具解析器必配装配函数并登记)。等待纪律同步升级 SSE 首选(§16.54)。
- **§16.57 预览目录兜底+落轨纪律(2026-11-24 用户报障「预览失败:未定位到影片项目目录」+「会话生成的素材应放到剪辑轨道上」)**: ①**预览目录兜底**——页面侧 tintinFilmDir 偶发为空(嵌入页 /open 无 /projects 路由,openfilm:currentProject 解析不到)=媒体预览/另存全灭;修=project-file-read/save-as 主进程侧加 studio.json recent[0] 回退(与 library:download 同款兜底),页面传空项目不再报错;registerNativeShellChannels 增 channelHome 依赖。②**落轨纪律**(用户裁决「会话生成的素材应放到剪辑轨道上」): WORK_RULES 3b + TINTIN_PERSONA 2b——产物落盘后必须立即插入时间线(openfilm CLI/film.html),禁止只落盘不上轨;对效果不满意也要先插上让用户看实际效果,去留由用户决定,不得以「效果可能不好」替用户跳过(1124 视频换角色首跑即此病:agent 自判不合格没上轨)。film-acp.spec 14 过;lib 重编经 **hot-sync:archives 脚本**机械热刷(铁律 20 首用,--verify 归零);check:handoff/check:tintin/variants 绿。待用户重启验收。

- **§16.58 即梦 CLI 进视频剪辑技能管理(2026-11-25 用户裁决「放到技能管理,属于一种技能;设置方法和封面制作一样;开关默认开;登录后有 CLI 能力默认用即梦 CLI」)**: 推翻旧文档 jimeng-cli-session-support §6「登录入口只放封面」的暂定口径,本次为新裁决。①UI=vendored `FilmDreaminaSkill.tsx`(useFilmDreamina hook+DreaminaLine 完整行)+`PluginsPane.tsx` Mine/Skills 两处 Shelf 直排(不套 GroupList,§16.42 追记);状态/设备码登录(login-start→材料→login-status 3s 轮询)/退出/官方技能安装删除,设置流程与封面 `server-settings.tsx` 同构。②桥=新 `src/tintin/film-dreamina-channels.ts`(registerFilmDreaminaChannels,经 `native-shell-channels.ts` 注册)+`studio-preload.ts` 暴露 `openfilmNative.dreamina.call`;**独立开关 `dreamina.preferInFilm`(缺省开,`!==false`),与封面 `preferInSkills` 解耦——封面后续删除**。③能力=CLI 本身图片(`text2image/image2image/image_upscale`)+视频(`text2video/image2video/frames2video/multiframe2video/multimodal2video`)都有;仓库 `DREAMINA_GENERATE_COMMANDS` 静态表即 -h 实测白名单,无 capabilities 子命令,以 `capabilities` action 返回命令/类别/比例,运行时仍以 `dreamina <cmd> -h` 为准(本机 1.4.14 vs 证据 1.4.21)。④会话=film-acp 启动时把已装技能同步进 agent home(开关关=撤下),人设前缀注入"优先 CLI,未登录/失败回退 create_*";`openfilm/SKILL.md` 解除"只能 create_*"禁令,给出唯一例外=本地 dreamina CLI(submit_id+gen_status=success+download_dir 落 assets/tintin)。⑤门禁=变体白名单登记 film-dreamina-channels.ts,锚点 ×4;共享侧补 dreamina.d.ts/dreamina-logic.d.ts 类型声明。生效需重编 film shell + 主进程 lib 并重启客户端。

- **§16.59 封面制作整体删除 + 即梦 CLI 技能卡 UI 对齐(2026-11-25 用户裁决「视频剪辑里的即梦完成后,封面制作就可以删除了」)**: 用户选定「整个删除封面插件」。①删除 `dsh-tintin-cover-plugin/` 工作区及全部接线:cordis.patch 挂载、bundle 的 loadCoverEngine 静态 import 与 renderCover 注入、侧栏 VIEWS 条目(墓碑也删除)、ServerSettingsDialog 的 `/tintin/ipc/cover/mcp/discover`+server-config(两侧 Vue 与测试同步收窄为纯地址表单)、verify-cover-payload/payload-complete 及 afterPack 封面补齐钩子(lite 标记改由 afterPack 写入产物 `resources/.tintin-lite`,installer.nsh 路径同步)、四个 workspace manifest/yarn.lock/.gitignore/变体白名单/锚点(150→135)。②`film_render` 的 renderCover 钩子为 best-effort 守卫,失去注入后自然跳过,film-tools.js 的死代码保留(锚点仍在,零风险)。③即梦技能卡 UI 修正:开关换用上游 `SettingsSwitch`(与插件行同款胶囊),退出登录改文字按钮;删除图标原用于卸载已装的官方即梦技能(删技能=下次会话不再同步进 agent home),按用户要求移除;未登录态仍提供「安装技能」。④已登录但 CLI 进程因复用本地 OAuth 立即退出时,login-start 返回 alreadyLoggedIn 而非假错误文案。生效需重编 film shell 与主进程 lib,并热刷/重启客户端。

- **§16.60 Remotion 再评估(2026-11-25 用户质疑后的口径更正;仅记录判断,不实施)**: 推翻 §16.59 里「客户端集成会引入第二套无头浏览器=必然出问题」的绝对化说法——那只是**被删封面插件的打包形态**问题(它把 renderer + `.remotion/chrome-headless-shell` ~283MB 塞进插件 `node_modules`,而 OpenFilm 已随包带 Playwright Chromium;electron-builder 丢嵌套缓存→静默下载→挂死的事故链见 cover-editor-optimization §7.x),**不是 Remotion 与 OpenFilm 的技术冲突**。旧引擎本来就用 `browserExecutable` 指向包内浏览器(git show HEAD:dsh-tintin-cover-plugin/src/engine.ts),同一参数理论上可指向 OpenFilm 现有 headless Chromium(按铁律 14 需实测版本兼容)。①**功能定位**:Remotion 是「模板+props→确定性 MP4 素材」的生成器,OpenFilm 是「时间线→film.html→MP4」的剪辑/合成器,两者不抢活;Remotion 出的 MP4 作为 clip 落轨即可。②**OpenFilm 并非没有生成能力**:上游自带 fal/volcengine/openrouter/google provider(Seedance/可灵/Veo,zh-CN.ts:4005-4015),但都需用户自己的 API Key;TinTin 裁决「永不向用户要 API key」(openfilm/SKILL.md:16),故生成走服务端 ComfyGen `create_video` + 视频剪辑技能里的即梦 CLI。三种「生成」须分清:AI 素材(服务端/CLI,有画面感但慢且产物不透明)、代码驱动素材(模板+props 确定性视频——Remotion 的活,当前仅 `window.film.frame(t)` 页面半成型,缺「选模板+填参→一段 clip」一等工具)、剪辑合成(film_compile/film_render)。③**价值结论**:补「代码驱动素材生成」缺口有价值,且不与现有链冲突;真正权衡不是「会不会打架」,而是部署形态——客户端可复用现有 Chromium(避开双缓存)、离线低延迟,但要带 runtime 且有未决商用授权;服务端不增客户端载荷、模板/字体集中管理、授权集中,但要新开 `/render/remotion` 任务 API、props 沙箱、渲染 worker,产物同样不透明。倾向「素材生成=共享模板库」的用户场景⇒服务端更合适;若强调离线/低延迟且实测确认 Chromium 复用可行,客户端亦可。④**本次不动**:按用户「暂时不用,只解决打包问题」,不新建 workspace/API/工具,仅更正口径并保留可选路径;真要实施需按铁律 12 补用户裁决或实测证据,并走铁律 20 的全部门禁。⑤打包侧修复已随 §16.59 落到 `TinTin_DSH_Release_Builder/build.js`(ensureStagingRemotion/cover stage 门禁/菜单文案)与 `check-lite-install.ps1`,`node --check` 通过。

- **§16.61 会话素材预览/下载「未定位到影片项目目录」根因在渲染层前置守卫(2026-11-25 用户报障「点了查看和下载都报错,你不是解决了吗」)**: §16.53 的兜底只加在主进程 `native-shell-channels.ts resolveFilmProject()`(studio.json recent[0]),但 `FileChangesList.tsx` 媒体行在点眼睛/下载时先调 `openfilmNative.tintinFilmDir()`——该桥走 `ipcRenderer.invoke('openfilm:currentProject')`,**主进程没有任何 Electron IPC handler**(只存在 bundle 的 HTTP 插件通道 `/tintin/ipc/openfilm:currentProject`,preload 够不着)→ invoke reject→preload catch 返回 `''`→UI 第 93 行 `if (!project) throw new Error('未定位到影片项目目录')`→第 108 行弹 `保存失败：…`,**根本没走到主进程兜底**。修=删掉该前置 throw,空 project 原样传 `payload`,由主进程 `resolveProjectFile` 用 studio.json 兜底(实测该路径存在且四个文件都在其 assets/tintin/)。**与新旧文件无关**:FileChange 只存项目相对路径,老记录和新记录同构;若文件属于别的项目只会报 ENOENT 而非本错误。需重启正在跑的 staging 实例(renderer 重载新 chunk);%LOCALAPPDATA%\Programs\TinTin 是 11-20 旧包且不在 hot-sync 落点,需重打包才更新。配套:shell 重编+hot-sync:archives 四归档+verify 全绿,新增锚 FileChangesList `projectFile.saveAs(payload)`。②**会话素材能否拖进右侧剪辑轨道/画面**:当前不支持——`FileChangesList` 媒体行不是 draggable、无 onDragStart/dataTransfer;Studio 拖放只认 `application/x-openfilm-resource`(`resource-drag.ts:14`,生产者仅 MediaPool/SourcePreview/LibraryDrawer)或 OS `Files`(Timeline.tsx:2403-2406/CanvasView.tsx:1639-1660),chat 不产这两种载荷;app-bridge/preload 也无插轨 API。现行可用路径=智能体按落轨纪律直接改 film.html/openfilm CLI,或媒体面板导入后拖轨、资源管理器文件拖轨。若要支持,最小改法=给媒体行加 draggable + 复用 `setResourceDragData`(chat 已 import 该模块于 studio-transfer.ts),Studio 侧无需改;属新功能,本次未做。

- **§16.62 即梦 CLI 界面拆分为「我的开关 / 技能详情」(2026-11-25 用户裁决「两块定义应该分开」)**: ①「我的」页取消登录/能力整行,改为货架标题行右侧只放**默认开关**(`DreaminaToggle`,独立键 `dreamina.preferInFilm`,缺省开),标题说明「登录与能力详情见技能」;该行直接以 `<section>` + 同款 header 类渲染,不改上游 `Shelf`(它右侧只有 `all` See all 位)。②「技能」页 `DreaminaLine` 改为详情卡:登录/退出、安装技能、**「详情」展开按钮**;展开后显示账户信息(积分余额 `status.credit`、VIP `status.vipLevel`、用户 `status.userId`,来自 `summarizeStatus` 对 `user_credit` JSON 的归一)与 **8 项生成能力表**(command + 图片/视频分类 + 支持比例,来自 `capabilities` action 的 `DREAMINA_GENERATE_COMMANDS`/比例字典)。③`DreaminaView.capabilities` 从字符串数组改为对象数组以承载详情。④锚点新增 `DreaminaToggle`(我的/技能两处分离),shell 重编 + hot-sync:archives 四归档 + verify 全绿;需重启客户端生效。

- **§16.63 文案混剪「在线搜索」启用(2026-11-25 用户裁决「素材库已有在线搜索,混剪里还没启用」)**: 服务端契约已具备=`POST /material/stock_search`(Pexels/Pixabay;body `{query,kind,page,per}`,响应 `{items[{id,type,thumb,url,width,height,duration_sec,author,provider}],page,provider}`,无 total),素材库 `MaterialLibrary.vue` 的在线 tab 是实测可用参照;下载走 `window.tintin.server.downloadResult(url, localPath)`。①新增 `useOnlineStock.ts`(纯搜索+OnlineItem 归一化+stock: serverPath)与 `useOnlineStockPicker.ts`(列表/勾选/分页状态 + addOnlineToPool 行转换),两者供素材库与混剪共用(铁律 8)。②`CopywritingStep2Panel.vue` 的占位 `「在线搜索」素材来源暂不支持` 换成 `<OnlineStockPanel>`;勾选→素材池直接转 `SplitSceneRow`(`clipUrl=it.url` 外链,合成阶段 downloadResult 按需下载;`serverPath=stock:<key>` 不伪装 `material://`),沿用既有 智能匹配→tab.clipGroups→concat 链;无时长回落图片时长。`AI生成/混合` 仍是占位。③**行门禁拆分**:面板基线锁 1332 行,故整个在线 tab UI 拆到 `OnlineStockPanel.vue`、逻辑进两个 composable,面板只留 2 行;新增锚点。④media bundle 209 用例全绿、dist/client.js 重编;check:tintin(138 锚)绿。安装版 media bundle dist 不在 hot-sync:archives 落点,需重打包或手工热刷 client.js 后重启。

- **§16.64 在线搜索/AI生成下沉到「按镜头」(2026-11-25 用户裁决「搜索和生成需要和每个镜头匹配去搜索和生成,所以不是选择素材里;通过分析镜头来搜索和生成视频」)**: ①`CopywritingStep2Panel` 的「选择素材」tab 收缩为只剩 本地上传/素材库,删除在线搜索面板、占位文案与全局入池处理;素材库/上传的池素材仍走智能分配。②`CopywritingStoryboard.vue` 的每个未绑定镜头底部新增「在线搜索」「AI生成」两按钮(material 态、仅 `!boundClips(i).length` 显示),四步共用组件但只有第三步出现。③新 `useShotMaterialGen.ts`:在线=以 `shot.visual`(+产品)预填关键词打开 `OnlineStockPanel(single)`,命中后 `downloadResult` 落 `montage_cache/<job>/stock/`、入池并 `bindShotMaterial(shotIdx,newIdx)`;AI=`POST /generate/video {prompt:shot.visual,duration:shot.duration,aspect by tab.layout,resolution:720p}`→`tasksUnifiedItem` 轮询(3s 间隔、30 分钟预算,不复用 10 分钟的 startPolling)→`downloadResult` 落 `generated/`→入池绑定,状态/错误原文显示。④`API_PATHS.generate.video` 补进 server-api.ts;`useOnlineStock*`/`OnlineStockPanel` 保留为按镜头复用。⑤行门禁:面板继续压在 1332 行基线内,新 UI 全在子组件/composable;锚点更新。typecheck 零新增红、209 用例绿、dist/client.js 重建、check:tintin(139 锚)绿。风险:服务端 /generate/video 的 comfygen worker 历史上有 422 契约漂移记录,须实测确认健康;客户端不静默兜底,错误原文透传。

- **§16.65 两处数据口径修正(2026-11-25)**: ①`productDescFromInfo`/`buildVoiceoverPayload` 只认 `modelName`,而 `applyScriptProduct` 写入 `sharedProductInfo.model`,导致文案混剪 Step1 生成 `product_desc` 时型号丢失(projectSignature 与 genVoiceoverCandidates 两处调用均受影响);修=两个纯函数在 `modelName` 为空时回落 `model`(保留 modelName 优先),`buildVoiceoverPayload` 的 Step2 调用仍显式映射不受影响。②`GET /copywriting/platforms` 的 `guide` 字段前端拉了却从不读(文案混剪 `useCopywritingMontage` 与仿视频 `useImitationVideo` 两处),平台风格指引由服务端按 `platform` 织入,客户端保留即死数据;修=`PlatformItem`/`ivPlatformOptions` 类型与 map/兜底项去掉 guide,响应断言同步收窄。测试补 model 回落与优先顺序一例(210 绿)、SSR fake shell 同步;typecheck 零新增红、dist/client.js 重建、check:tintin(139 锚)绿。

- **§16.66 Step1 文案来源拆「AI生成文案 / 输入文案」两 tab(2026-11-25 用户裁决)**: 原方案一/方案二+提示词+平台+生成按钮收进 `AI生成文案` tab;新增 `输入文案` tab(文本框 + 「使用文案」按钮)。点击「使用文案」经新增 `appendManualCopy(text)`:以 `addStoryboardTab({name:'输入文案',narrative,shots:[],productBrief})` 追加一份口播文案 tab 并激活,成功后清空输入框——与采用一份 AI 文案等价但**不替换**已有纯文案 tab(区别于 `loadCopyCandidateTabs` 的整批替换),所以可连续输入逐份追加。composable 侧把 `addStoryboardTab` 从 step3 暴露上提。锚点 ×2,typecheck 零新增红、210 用例绿、dist/client.js 重建、check:tintin(141 锚)绿。

- **§16.67 发布构建模式 3 默认离线(2026-11-25 用户裁决「保持模式 3 输出但离线」)**: 外部构建器 `TinTin_DSH_Release_Builder/build.js` 的模式 3(仅 win-unpacked)此前因「同 1 但跳 NSIS」继承 `aa:prepare-release` 的 GitHub `ls-remote` 新鲜度检查,GitHub ETIMEDOUT 时前置检查即失败;改为模式 3 默认 `AA_LOCAL`(vendored provenance commit + tarball sha256 校验,实测当前 c53305b9…/产物匹配),跳过 GitHub 探测,输出仍是仅 win-unpacked;新增 `--aa-online` 显式切回联网核对,菜单/速查表同步。`--aa-local` 仍供模式 1/4 使用。代价=不发现官方 main 前进(build-info.json 记 anchor=local-vendored),正式发布若要核对上游用模式 1/4 或 `--aa-online`。

- **§16.68 文案输入框加倍 + 分镜脚本名日期开头并完整显示(2026-11-26 用户裁决)**: ①Step1「输入文案」textarea `rows` 6→12(默认高度翻倍,`.gen-textarea` 无高度上限,rows 决定)。②新增 `datedStoryboardName`/`storyboardDatePrefix` 纯函数(置于 `copywritingMontageStep3VoiceLogic`),`addStoryboardTab` 统一给新建 tab 名加 `YYYY-MM-DD ` 前缀(已是日期或 `分镜脚本_YYYYMMDD` 不重复加);自增正则与 `isAutoStoryboardName`/voiceSync 回学同步改为容忍日期前缀,去掉 20 字截断以便全名保存。`CopywritingStoryboard` 的 `.sb-tab-name` 改 `white-space:normal;overflow-wrap:anywhere`、`.sb-tab` 固定高 30px 改 `min-height:30px;height:auto`,父级已 flex-wrap,长名完整换行显示。测试补日期前缀/回学 4 例(229 绿)、typecheck 零新增红、dist/client.js 重建、check:tintin(141 锚)绿。

- **§16.69 文案输入框/脚本名行口径更正(2026-11-26)**: §16.68 中「输入文案 textarea rows 6→12」系误解用户原意,已恢复 `rows=6`(高度不变)。用户实际诉求是「整个脚本名称所在行,按上限 10 个等分占用,每个名称能显示多少显示多少」:`CopywritingStoryboard` 的 `.sb-tabs` 改 `flex-wrap:nowrap`、`.sb-tab` 改 `flex:1 1 0;min-width:0`(10 个 tab 平分该行)。`.sb-tab-name` 保持可换行不截断,`.sb-flex` 不再抢占伸缩,重命名框 `max-width:100%`。229 用例绿、check:tintin(141 锚)绿、dist/client.js 重建。

- **§16.70 口径再更正(2026-11-26)**: §16.69 把输入框 `rows` 恢复为 6 属误解——用户明确是两个独立需求:①「输入文案」输入框高度确实要翻倍(`rows=12`,已恢复);②分镜脚本名显示不全属另一件事(§16.69 的 `.sb-tabs` 十等分/nowrap/名称可换行改动保留)。两处同时生效。

- **§16.71 脚本名显示再更正(2026-11-26)**: 分镜脚本名保持**单行不换行**(`.sb-tab-name` 恢复 `white-space:nowrap;overflow:visible`,不做省略号/截断),tab 仍按上限 10 等分同一行;名字过长时整名横向完整显示,不折行也不裁切。

- **§16.72 脚本名最终显示规则(2026-11-26)**: tab 保持上限 10 单行等分(`flex:1 1 0;min-width:0`),名称单行不换行;超出自己份额时用省略号裁切(`.sb-tab-name { min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap }`),完整名字仍挂在 `:title` 悬停可见。覆盖 §16.69-§16.71 的中间口径。

- **§16.73 输入文案 textarea 高度不生效根因(2026-11-26)**: `rows=12` 与 `.gen-textarea{height:auto}` 源码都在,但 Vite 打包后同作用域内 `.input[data-v]{height:32px}` 排在 `.gen-textarea[data-v]{height:auto}` 之后且**特异性相同**, cascade 后者被前者覆盖,输入框实际保持 32px——截图看到「高度没变」即此因,非产物未热刷(运行实例 client.js 与工作区 dist hash 一致)。修=选择器升特异性为 `textarea.gen-textarea{...}`(元素+类+属性),`.input` 不再覆盖;重建 dist/client.js 并手工热刷全部 5 个 release 归档的 `win-unpacked/resources/app/node_modules/dsh-tintin-media-bundle/dist/client.js`(hash 已对齐)。需重启客户端让渲染层重新加载 JS 才可见。

- **§16.74 脚本名带时分 + tab 严格十分之一(2026-11-26 用户裁决)**: `storyboardDatePrefix` 改为 `YYYY-MM-DD HH:mm`(本地时间),`datedStoryboardName`/`isAutoStoryboardName`/`nextStoryboardName` 的正则与测试同步(231 绿)。`CopywritingStoryboard` 的 tab 由 `flex:1 1 0`(单个 tab 会占满整行)改为 `flex:0 1 calc(10% - 4px);max-width:calc(10% - 4px)`,`.sb-flex` 恢复吸收剩余空间——每个脚本严格占行宽 1/10(最多 10 个),名称超出仍省略号,完整名在 title。dist/client.js 重建并热刷 5 个 release 归档;需重启客户端生效。

- **§16.75 口播配音「拆分声音到分镜脚本」按钮改造(2026-11-26 用户裁决)**: 按钮从批量克隆卡片内移到卡片外、导航行上方**独占一行**(`CopywritingStep3Panel` 模板插在 `</section>` 与 `.row.between` 之间);去掉 `variant="secondary" size="small"`,改默认主按钮(蓝色,与「开始批量克隆人声合成」同色),`.split-voice-row :deep(.t-button){flex:1 1 0}` 拉满整行。点击时新增真实运行过程:局部 `splitDone/splitTotal/splitProgress`,按脚本逐轮 `splitDone++`,显示「正在拆分声音 X/Y：逐镜对齐口播」+ 复用 `.clone-progress-bar/.clone-progress-fill` 进度条;完成/失败文案仍就地回显。231 用例绿、check:tintin(141 锚)绿、dist/client.js 重建并热刷 5 个 release 归档,需重启客户端生效。

- **§16.76 媒体工具产品名「文案混剪」→「文案智剪」(2026-11-26 用户裁决)**: 纯展示文案改名,内部标识不变(工具 id `copywriting-montage`、localStorage 键、API 路径、组件/文件名全部保持)。改动 `dsh-tintin-media-bundle/src/`:App.vue 工具卡标题、仿视频特效包装/合成步的跨工具提示文案、视频去水印字幕的「字幕样式」标题、导出到视频剪辑的项目名、音频库上传 tags 及对应注释(共 21 处中文字串替换)。dist/client.js 重建并热刷 5 个 release 归档;231→230 用例绿(并发测试变动)、check:tintin(141 锚)绿。需重启客户端生效。

- **§16.77 未完成克隆禁用声音拆分(2026-11-26 用户裁决「没有声音克隆完成，不能进行拆分」)**: `CopywritingStep3Panel` 新增 `canSplitVoice = !voiceBusy && storyboards.some(t => t.scriptId && t.voiceAudioId && t.shots.length)`,「拆分声音到分镜脚本」主按钮 `:disabled="!canSplitVoice"`,禁用时 tooltip/就地提示改为「先完成批量克隆人声合成…」;克隆进行中或未生成任何口播音频都不能点,避免无效请求。230 用例绿、check:tintin(141 锚)绿、dist/client.js 重建并热刷 5 个 release 归档,需重启生效。

- **§16.78 openfilm-shell 依赖收编进根 yarn workspace(2026-11-27 用户裁决「所有需要的依赖归本工程统一供给,不要游离在工程管理外的独立安装」)**: 背景=搬机后 `openfilm-shell/node_modules` 缺失,`dsh-tintin-bundle` 门禁测试 import 其 TS 源码时报 `Cannot find package 'lexical'`(原机 11 月经 build.mjs 兜底 npm 安装的产物属安装态、不随代码迁移,而该子包此前不在 yarn workspaces 内,`corepack yarn install` 永不补它);16:10 那轮门禁假绿(vitest results 缓存痕迹)不可信,以修复前复跑仍红为准。改动=①根 `package.json` workspaces 与 `scripts/verify-layout.mjs` 期望清单同步收编 `dsh-tintin-bundle/openfilm-shell` 为第 13 个 workspace;②删除 `openfilm-shell/package-lock.json`(yarn.lock 为单一事实源);③`build.mjs` 的 npm 兜底安装块改为「依赖缺失即报错并指向仓库根 `corepack yarn install`」,vendor 树 `node_modules` junction 解析逻辑不变(仍指向本目录 node_modules,现由 yarn 供给);④临时性测试守卫 `ensure-openfilm-shell-deps.mjs` 已删(结构修复替代,Yarn 4 默认不执行 pre 钩子故曾用脚本串联)。版本面核对=lexical 0.49.0 与三个桌面包安装版完全一致(yarn 收敛单解析),react 18(桌面)/19(子包)、vite 7(子包构建)/8(bundle 测试链)多版本并存由 lockfile 分辨率承载,`nmHoistingLimits: workspaces` 保证安装产物仍隔离在本目录 node_modules,与桌面包不混树——官方聊天版本锚定的设计意图保持,仅供给通道统一。验证=根 `yarn install` 重建 lockfile(+129 包 +255.89MiB)后 `--immutable` 复跑绿;verify-layout/verify-desktop-variants 绿;dsh-tintin-bundle 门禁 24 文件 218 用例绿。自此新机器/新 clone 一条 `corepack yarn install` 即完成全工程依赖供给,openfilm-shell 依赖不再游离。

- **§16.79 AI 生成组串行流水线 + 闸前排队豁免（2026-11-27 用户报障「客户端超时失败,服务端视频还在生成」实测裁决）**: 实证=成功任务 `c_3f4359ca-6` 统一日志全文:20:11:15 受理→「在途闸等待: 引擎在途 1 个 job（cap=1）」→20:21:25 放行（**闸前等 610s**）→20:24:22 完成（**真实生成仅 ~3min**,总耗时 787.2s 压线 15 分钟）。根因三条叠加:①`batchGenerateAI` 原 11-26 裁决的 `Promise.all` 并发提交,而服务端文生视全局在途闸 cap=1 串行放行;②每镜 15 分钟窗口的排队豁免只认 `status∈{queued,pending,waiting}`,闸前等待期服务端 status 不在词表→排队全被计入窗口→后位镜成批误判超时（7 镜实况=1 成 5 超时 1 进行中,客户端判死发 `/tasks/batch_cancel` 后服务端队列还在烧）;③取消 `void` 发出不等结果,路由/契约不符时永不可见。修=①`batchGenerateAI` 改逐镜流水线（推翻 11-26 并行口径;cap=1 下并发不损吞吐,同 A-Roll §8 互斥实测裁决,前一镜终态再提交下一镜,闸前等待≈0;停止=当前镜取消+不再提交后续）;②`runShotGen` 轮询豁免词表扩一档:统一任务 `log` 末条含「在途闸等待」视同排队（服务端日志契约实证）,窗口同步后移,就地文案「已提交,服务端在途闸排队…」;③超时/停止经 `cancelNow()` 等待并回显取消结果,超时消息带「闸前排队约 Xs｜末次观测 status=Y」可观测字段。回归=shot-material-gen 257 用例绿（新增串行落轨/闸前豁免+超时消息 3 断言组,停止用例改串行口径）;typecheck 零新增红（2 个既有红来自 cd4b72ad2d 批次的 Step4Final/useServerTask,非本改动文件）;dist/client.js 重建。遗留=服务端侧根治（闸前等待显式置 `status='queued'` 或任务记录加 `started_at`）应在 TinTin_AI_Agent_Server 仓库落,客户端此为兜底。

- **§16.80 剪映导出三轨对齐 + 带声 A-Roll 音频源切换（2026-11-27 用户报障「字幕/视频/语音三轨不对齐,末段长图片」实测裁决）**: 根因实证=①视频侧时长(方案 useDurs,智能匹配估算)与真实克隆旁白时长脱钩,差值全压导出器末段慢放(jianying-exporter「配音末端>视频轨末端:末段慢速延长铺满」)——末段是图片素材时即「很长的静态图」;②字幕窗口 srtLimitUs=方案视频时长,语音更长时尾部旁白无字幕;③末段慢放基准若是 aroll 数字人段,speed<1=口型渐错(下载产物实测无音轨,口型同步完全依赖时长一致)。用户裁决三层:整段克隆旁白保留;带声 A-Roll(实测有音轨)→该方案整段旁白静音、aroll 段放自带口型音轨(音轨=该镜旁白权威源);其余按口型保护模型。修=①`exportMontageTracksDraft` aroll 槽位=probe 内在时长(不裁不慢放);②宿主新增 `ffmpeg:probeHasAudio`(parseFfmpegInfo 复用,无 ffprobe 依赖)+global.d.ts 类型;③纯 aroll 带声方案:voiceClips 不挂整段旁白、`muteVideoAudio` 改逐段数组(aroll 段 volume=1 其余=0)、口播门禁计入口播完整口径;混合方案(带声 aroll+素材镜并存)暂不切换防双重人声,arollMuteNotes 回显导出成功文案;④`srtLimitUs=max(视频时长,旁白时长)` 修字幕截断;⑤导出器末段慢放基准排除 aroll(`contentSegRefs` 段-轨属表,全 aroll 时放弃延长)。回归=bundle 219 用例绿(新增「aroll 不作慢放基准:素材尾段吸收旁白窗」回归,通道白名单 8→9);media 257 用例绿;typecheck 零新增红(2 既有红=cd4b72ad2d 批次);dist/client.js 重建。遗留=逐镜旁白时长驱动 b-roll 槽位(需 split-by-shots 数据接线)+服务端 aroll 产物带内嵌音轨后自动生效本裁决。
（§16.80 补记:行门禁基线 jianying-exporter.js 2228→2230,容纳口型保护逻辑与契约注释,压缩后仍超 2 行）
（§16.80 补记②:字幕跟随裁决——带声 A-Roll 方案的字幕跟随视频自带音轨走:aroll 段是 worker 用该镜旁白驱动生成的口型视频（cut_wav_window 与整段旁白同一时间基),槽位=内在时长后 aligned.srt 的条目即落在对应镜窗内;若实测观察到字幕与视频人声漂移,升级路径=服务端提供对「aroll 抽取音轨拼接」的对齐端点,字幕改按其产物重排——当前以同源近似实现）
（§16.80 补记③:对齐方向裁决——语音不动做主轨,视频恒盖住语音:旁白>方案视频总长时亏空只摊非 aroll 段(纯函数 applyVoiceCoverShortfall@Step4FxBgmLogic,只升不降按原比例,aroll 内在时长锁死),素材短于槽位由导出器慢放/图片垫底承接——Σ槽位≥旁白时长后「声音比视频长」的尾部慢放从机制上消失;根因=方案槽位原是 LLM 分镜脚本的 shot.duration 估算而非真实 TTS 时长。回归=voice-cover 3 用例(亏空分摊/已盖住原样/无旁白回退),media 260 用例绿,typecheck 零新增红(基线 8=cd4b72ad2d 批次),dist/client.js 重建。）
（§16.80 补记④:口型对齐机制修正——「视频内在时长天然等于切窗时长」不成立:数字人生成存在偏移,产物时长/内部口型时序与驱动音频切窗不一致(长度漂移+起点偏移两种形态)。对齐权威锚点=worker 切窗(服务端持有);客户端对无音轨产物只能 best-effort 锁内在时长(防二次错位),波形相似性(互相关)验证/纠偏需产物含音轨,客户端不可行。根治路径=服务端把该镜切窗音频 mux 进 A-Roll 产物(音画同长由封装保证)——落地后本包已实现的 probeHasAudio→旁白静音/aroll 自带音轨路径自动生效,Σ槽位=旁白恒等恢复。同批修正 FxBgmLogic/Step4Final 两处「恒等对齐」注释为 best-effort 表述。）
（§16.80 补记⑤:声波对齐器落地——用户裁决「切窗/脚本窗只是生成驱动信号,帧级偏移跨镜累积,声音的对齐就是声波」:新增宿主 `lib/montage/aroll-audio-align.js`(s16le pipe 抽单声道 PCM→峰值包络 100Hz→NCC 归一化互相关定位)+`ffmpeg:arollAlign` 通道(白名单 9→10)+纯函数回归 8 用例(同源切段回定位/幅值缩放容忍/无关波形不达阈/搜索窗限定/残差)。对齐语义:每条 aroll 音轨与整段旁白互相关测出真实起点→槽位按实测窗摆放(b-roll 补缝,Σ=旁白),元数据(切窗/脚本窗/时长估算)全部降级为搜索窗先验。生效前提=服务端 mux 切窗音频进产物(补记④);产物无音轨时 matched=false 回退估算窗,纯 aroll 带声方案槽位=内在时长天然自洽不受影响。同批修正合成测试包络恒定幅值导致 NCC 零方差退化的测试缺陷(真实语音包络具备逐采样方差,加确定性调制)。）
（§16.80 补记⑥:方案裁决与裁切接线——方案1=克隆声音为基准+声波相似性定位+按实测窗裁切口型视频(整段旁白/aligned.srt/timing.json/关键词命中全部既有对齐资产原样有效);方案2=废弃整段旁白改以口型视频自带声音为准——被否,三重代价=无意义漂移帧保留+字幕须按新音轨重生成(波及文字模板/花字/关键词三效果轨重排)+混合方案素材镜旁白缺口。两方案共同前提=服务端把切窗音频 mux 进 A-Roll 产物(TinTin_AI_Agent_Server 仓库,唯一外部依赖)。客户端接线(休眠至 mux 落地):带声 aroll 登记 measureTasks→抽音轨(ffmpeg:extractAudio)→ffmpeg:arollAlign NCC 实测窗→实测时长覆盖内在时长(未匹配回退)→applyVoiceCoverFit 精确拟合 Σ槽位=旁白;global.d.ts 补 arollAlign 类型。262 用例绿、typecheck 零新增红(基线 8)、dist/client.js 重建。）
（§16.80 补记⑦:对齐锚点终审——用户裁决「切窗/脚本窗只是生成驱动信号,帧级偏移跨镜累积,声音的对齐就是声波」:撤销切窗元数据（scheduled 任务 voice_start/end）落槽接线,对齐唯一锚点=声波互相关实测窗（aroll-audio-align NCC,补记⑤）;搜索窗放宽估算位 ±30s 容纳跨镜累积漂移。服务端 mux 仍是生效前提（补记④）;同批补记⑥的方案2 拒因补全=字幕重排波及文字模板/花字/关键词三效果轨。）

- **§16.81 A-Roll 退役按镜制改整体停顿段制（2026-11-28 用户裁决五点）**: 背景=按镜生成 A-Roll 分镜多→拼接错乱、原声节奏错、中间拼无意义视频段。裁决:①A-Roll 不按分镜生成;②「拆分声音到分镜脚本」改按自然停顿（服务端更新接口）;③口播配音步（图2）改第四步式左右布局——左=脚本、右=口播文案/克隆声音/配置/拆分声音/A-Roll 组（自视频素材步迁入）,拆分结果=按自然停顿任务列表（默认全选）,选人物图后提交逐段串行执行（同 §16.79 口径）;④分镜脚本删 aroll 占位（保留素材/AI生成/在线搜索三轨功能不变）;⑤导出时 aroll 轨改整体轨不从分镜取。方案审定=叠层插播（A-Roll 整体轨铺满底层+B-roll 按分镜窗覆盖,时间轴=旁白时长）;契约策略=等服务端接口落地再动数据层;旧机制直接删除。本轮实现=①退役删除:ShotTrackSlots.aroll/markARoll/splitAudioId 字段、resolveShotTrack/markedShotIdxs 去 aroll、useShotMaterialGen 删 batchGenerateARoll/splitVoiceByScript/deps 三成员（619→320 行）、useCopywritingMontageArollPerShotSync.ts 整文件删、shell 装配与 Step3Voice 持久化/恢复去 mark_aroll/slots.aroll/split_audio_id、导出删按镜 aroll 取数+probeHasAudio/声波实测接线（muteVideoAudio 还原 true、applyVoiceCoverFit 保留=全体槽位拟合旁白）、TrackBatchBar 收窄 ai-only;②口播配音左右布局=CopywritingStoryboard sidePanel 复用（voice 态右栏自持口播文案全量框+克隆声音行）+#side 注入批量克隆/拆分声音（禁用态,契约落地后产出停顿段列表）/ArollPausePanel（新组件:人物图上传可用+停顿段任务列表壳+提交执行禁用态）/样本上传;③分镜卡三瓦片（素材/AI生成/在线搜索）;④视频素材右栏删 A-Roll 组。验证=media 244/bundle 227 用例绿（smoke 断言同步:右栏无 A-Roll 组/三轨瓦片/人物图迁出）、typecheck 零新增红（基线 8）、verify-layout/variants/check:tintin 绿、dist/client.js 重建。遗留=服务端两契约（按自然停顿拆分接口、每段数字人任务）落地后:停顿段数据层+串行执行器+导出叠层插播装配（aroll 整体底层轨+B-roll 分镜窗覆盖）。

- **§16.82 A-Roll 服务端 rhythm 契约对齐（2026-11-28 用户裁决「服务端已更新接口,进行对齐」）**: 契约实证（openapi.json+410 指引+任务 2043/2044 样本）=旧 `/audio/voice/split-by-shots` 退役（410+指引「直接提交 storyboard_generate stage=aroll（缺省 rhythm 模式）,服务端自动按停顿分段（段长≤20s）、逐段生成并拼接整条,无需先拆分音频」）,客户端**无拆分步**;提交体=`{task_type:storyboard_generate, params:{script_id, stage:'aroll', aroll_image, auto_montage:false}}`（无 aroll_shot_indexes/无 mode=缺省 rhythm）;产物=`result.material_id`（整条,缓存命中秒回）。实现=①`StoryboardTab.arollTrack`{local,taskId,materialId}+attach/restore 纯函数（copywritingMontageVoiceRefLogic 加 attachArollTrack/arollTrackFromScriptDetail,脚本根字段 aroll_material_id 透传,恢复侧按 material_id 重下载回填）;②`generateArollRhythm` 单任务执行器（useShotMaterialGen,防阻塞设计:全异步+防重入+提交 4 次退避（409 在飞）+queued 不计时（24h 帽）+动态总预算（base 15min+每估段 8min,旁白/20s 估段,封顶 120min）+运行停滞判死（15 分钟无日志/进度变化→取消）+停止（旗标→/scheduled/tasks/{id}/cancel）+失败原文逐字透传可就地重试）;③ArollPausePanel 接线:人物图→提交/停止/重试,分段进度条（任务日志宽容解析:含「段」行取 n/m 计数）+日志尾行就地显示+失败原文框;④Step3Panel 删「拆分声音（按自然停顿）」节（服务端自动拆分,无客户端拆分步）。防阻塞口径（用户裁决「注意每个任务的超时,重试,失败等的显示与处理,防止阻塞」）:queued/运行/停滞/超时四相分离计时,任何失败=原文+行动指引+重试入口,UI 零阻塞。验证=media 247 用例绿（新增 rhythm 3 回归:契约提交体+分段日志解析+整条落槽;失败透传+门控;停止+停滞判死）、bundle 227 绿、typecheck 零新增红、check:tintin 绿、dist/client.js 重建。遗留=导出叠层插播装配（aroll 整体底层轨 [0,旁白]+B-roll 分镜窗覆盖,exporter 需支持基座段+覆盖窗）下一轮接 tab.arollTrack。

- **§16.82 补记①:服务端 rhythm 契约实弹探针与客户端预置步（2026-11-28）**: 实弹探测三连（任务 2045/2046/2047）钉死两个服务端阻塞+一个客户端前置:①提交即败「aroll.source 非法: ''（digital_human|material；脚本根级 aroll 块先经 POST/PUT 配置）」→ 客户端新增 `syncArollRhythmPreset`（Step3Voice,payload 构造与脚本同步同源+aroll={mode:rhythm,source:digital_human,audio_id,image},POST /api/storyboard/scripts 300s+重试 1 次）,runner 在提交前 await 预置、失败即中断（依赖注入 deps.syncArollPreset,shell 装配经 Step3Voice）;②rhythm worker 段子任务提交自撞 §8 任务级互斥（任务 2047 实败「段任务提交失败(段 0) HTTP 409: 已有生成任务在飞(#2047 running)」——父任务持锁期间提交自己的子任务=自锁,服务端 bug）→ 单任务包干模式当前不可用;③`/digital-human/aroll` 直传端点内部 ReadTimeout 60s（5 秒段实测 500+trace_id,生成耗时>端点内部超时,服务端 bug）。客户端回归=rhythm 3 用例扩到预置契约（aroll 块钉定+先行断言）;停止用例抓出 runner 真 bug=停止旗标在预置 await 后被重置（预置相停止被静默抹→永挂）,修=旗标仅入口重置+预置后检查+void 取消微任务排空断言;停止用例另修模块态泄漏（上一用例 scheduled 残留使等待循环零推进误判）。分段/整条双通道（用户裁决「服务端支持分段和整体,客户端拼接导出草稿」）待服务端修复①②后实测定 result 分段暴露形态,再做导出叠层插播装配。

- **§16.82 补记②:口播配音右栏四项 UI 修正 + A-Roll 落地形态改「客户端停顿切分+逐段串行」(2026-11-28 用户裁决四点)**: ①口播文案及声音双组去重=Storyboard 内置右栏组门控 material 态（voice 态由 Step3Panel #side 组独持）;②右栏窄列换行=克隆组拆「模型选择+设置」/「开始声音克隆」两行（后者整行占满,.label nowrap 防竖排）,克隆声音播放条独立行;③**拆分声音按钮回归=客户端停顿切分**:宿主新增 `ffmpeg:voicePauseSplit`（silencedetect -32dB/0.35s 探静音→段界取静音中点、段长≤20s 超长回退切、<1.2s 并前段→逐段切 wav 落 cache/aroll_split）,通道白名单 10→11;runner 重构=rhythm scheduled 单任务（服务端自锁 bug,探针 2047）→**分段串行**:splitArollVoice（切分产出任务列表默认全选）+generateArollSegments（逐段 `server.arollGenerate` multipart 直传——宿主既有通道,mode 缺省改空串（单段≤20s 无需服务端再切）,一段一任务天然规避 §8 互斥;每段 15 分钟窗口/停滞 10 分钟判死/停止=batch_cancel 当前段/失败段不传染续跑下一段/重试=再点提交续跑未完成段）;产物逐段落 `tab.arollTrack.segments`（导出叠层插播的客户端拼装数据源）;syncArollRhythmPreset 随 rhythm 路径退役（直传端点不校验 source,探针实证）;④上传新样本区移回整界面底部全宽。验证=media 248/bundle 227 用例绿（分段流程 4 回归:拆分默认全选/逐段串行失败不传染/停止未启动段不提交/门控）、typecheck 零新增红、check:tintin/variants 绿、dist/client.js 重建。依赖=服务端修 `/digital-human/aroll` 内部 ReadTimeout 60s（探针 500 实证）后端到端可跑;导出叠层插播装配（segments→底层轨+覆盖窗）待分段产物实测后接入。
（§16.81 补记:分镜脚本页头行排版（2026-11-28 用户裁决）——收起/展开钮钉在基本信息行右端（.row.between 两端对齐,元信息左/钮右）,口播状态独立成行（.sb-status-line,不再与元信息/收起钮挤同一行 flex-wrap 错乱）;共享组件一处改=四步全脚本生效。）
（§16.81 补记②:数字人形象图片占位块（2026-11-28 用户裁决）——「上传人物图」按钮改图片占位块:点击上传（dialog+product-upload 链路不变）、上传后显图（本地路径 toFileUrl 预览,object-fit cover）、再点重传;占位比随分镜脚本画幅（横 16:9/竖 9:16,同分镜瓦片口径）;文案「上传人物图」→「上传数字人」,runner 门控文案同步,回归断言同步。）
（§16.81 补记③:口播配音右栏排版四项细修（2026-11-28 用户裁决）:①第二步进默认展开分镜卡（CopywritingStoryboard watch mode=voice→storyboardShotsExpanded=true,其余步骤维持收起默认;坑=watch 须在 defineProps 后声明,置前报 props 未初始化）;②参考声音播放条独立整行（不挤选择框）+参考文本默认 5 行+开始声音克隆整行占满+label nowrap 防窄列折字;③数字人形象占位块显图修复=用户自选目录先经 media:unlock 登记再做 toFileUrl 预览（白名单外路径此前 404 破图）,图片 object-fit:contain 居中完整显示+占位块高度 132px（原 ~88px 的 1.5 倍）;④拆分声音整行占满+删除「先完成批量声音克隆…才能拆分」占面提示（禁用态走 title）。）
（§16.81 补记④:数字人形象随 tab 留存（2026-11-28 用户报障「上一步/下一步跳转后上传的数字人丢失」）:根因=ArollPausePanel 形象三态(personRef/personLocal/personOk)为组件本地 ref,面板随步骤切换卸载重挂即丢。修=StoryboardTab 增 `arollImage{serverPath,localPath}`,上传成功双写激活 tab,面板挂载/切 tab 回读（watch immediate+media:unlock 再登记供预览）,personOk 改派生（!!personRef）。会话内跨步骤留存;跨会话重传即可（服务端仅在提交时收图）。）
（§16.81 补记⑤:克隆范围选择弹窗（2026-11-28 用户报障「克隆声音时两个脚本一起克隆,正确节奏被打乱——要像选择素材的智能分配一样先选脚本」）:开始声音克隆→弹出「选择要克隆声音的脚本」多选框（缺省只勾激活脚本;行内显字数/已有声/当前标记）→确认后 `startSynthesizeVoice({onlyTabIds})` 透传既有 `cloneAllTabVoices` 过滤（该口子 1105 重试机制已具备,零改克隆主体）;「只重试失败项」维持直通（lastCloneFailedIds 口径）。勾多个=各自克隆一条整段口播,互不影响。）
（§16.81 补记⑥:A-Roll 组按钮尺寸回常规（2026-11-28 用户再裁决）——拆分声音/提交生成任务此前整行拉伸（16.81 补记②④的占满口径）与右栏其他按钮观感不一致,改回常规尺寸自适应内容;此前「整行占满」口径就此被本条覆盖。）
（§16.82 补记②:切分源切到服务端整体路径（2026-11-28 用户裁决「客户端无语义切分能力,就用服务端的接口——服务端已更新」）:openapi 复扫确认服务端无独立停顿拆分接口——语义分段内嵌于 `/digital-human/aroll`（multipart 一次上传:人物图+整段克隆口播+script_id→服务端自动按自然停顿分段（段长≤20s）→逐段生成→拼接整条→202 {task_id,poll:tasks/unified/{id}}）;客户端声学切分（silencedetect）降级弃用主路径。实现=runner 换整体路径:①预置脚本根级 aroll 块（syncArollRhythmPreset@Step3Voice 重接,aroll={mode:rhythm,source:digital_human,audio_id,image},探针 2045 实证 worker 校验）;②`generateArollWhole`（arollGenerate 提交+统一任务轮询+防阻塞四相计时/动态预算/停滞判死/停止 batch_cancel/失败原文透传）;③产物整条 material_id 落 tab.arollTrack,result.shots 分段清单若暴露则 tolerant 落 segments（草稿逐段装配）;④ArollPausePanel 改单任务形态（形象占位块+提交+分段进度条+日志尾行+停止/重试）。客户端声学切分通道 voicePauseSplit/computePauseSegments（≤20s 硬上限贪心,纯函数 6 用例）保留为兜底不挂主路径。验证=media 247/bundle 227 绿（rhythm 3 回归:预置钉定+整段提交契约+分段日志解析+整条落槽;失败透传+门控;停止）、typecheck 零新增红、check:tintin 绿、dist/client.js 重建。遗留=服务端 rhythm worker 自锁（探针 2047）与 /digital-human/aroll ReadTimeout 60s 修复后端到端实测;分段暴露形态确认后导出叠层插播装配。
（§16.81 补记⑦:分段列表信息行合并+面板回挂分段主路径（2026-11-28 用户裁决）:①「已选 12/14 段」独立行删除,计数实时并入「拆分完成：N 段 · 已选 X/Y 段（勾选后提交逐段生成）」单行（补完成/失败计数随生成回显）;②分段串行 runner（客户端切分+任务列表+逐段 arollGenerate）确认为面板主路径并恢复挂接（服务端 rhythm 整体 runner 并存 dormant——rhythm worker 自锁未修）;③分段流程独立状态 arollSegFlow/arollSegs/arollSegsMsg/arollSegsBusy（不再混用整体 arollFlow 状态机）。切分源口径维持:客户端声学切分（≤20s 硬上限）为主,服务端语义分段待 rhythm 修复后另议。）
（§16.81 补记⑧:停顿段门禁红修正——贪心硬上限的测试期望笔误（[0,24] 会破 ≤20 上限,贪心不可前瞻,正确输出=[[0,20],[20,25]] 硬切优先）,Release Builder 门禁 202611281646 实证;期望修正后 bundle 233 绿。）
（§16.81 补记⑨:A-Roll 组按钮/占位块对齐终版（2026-11-28 用户再裁决,覆盖补记⑥的常规尺寸口径）——拆分声音/提交生成任务两钮恢复整行占满到右缘（与开始声音克隆同宽同形态）;数字人形象占位块整列居中（margin auto）。）
（§16.82 补记③:解绑全部与右栏智能分配同步（2026-11-28 用户报障「全部解绑后生成剪辑方案仍成功,且没有解绑前的素材——解绑应与右栏智能分配同步」）:根因=解绑全部（清 clipGroups+slots）后**不触发重新智能分配**——未绑镜保持空绑,若其余镜仍有源则生成校验通过（校验规则=每镜至少一轨有源,逐镜 resolveShotTrack,全空才拦）,方案自然缺解绑镜的素材。修=Storyboard unbindAllSources 发 `unbind-all` 事件,Step2Panel 监听→1.5s 防抖合并连点多镜→自动 `applyAssignment()` 全量重分配（池内素材重分配到勾选素材的镜,LLM 语义+循环兜底既有口径）——解绑即同步,生成时镜头已有重新分配的素材。行为口径=解绑不再意味着「空镜可生成」,而是「解绑即重新智能分配」。）
（§16.82 补记③:分段提交「图片不存在」修复（2026-11-28 用户报障 1731 版本逐段提交全败「图片不存在:/home/freya/...」）:根因=通道参数语义混用——`server:arollGenerate` multipart 直传的 imagePath 契约=**客户端本地文件**（host existsSync 校验后打包上传),而面板提交传了 product-upload 返回的**服务端路径**（旧 scheduled 通道才是服务端读图）→ Windows 客户端 existsSync(/home/freya/...)=false 全败。修=提交改传本地原图路径（personLocal）,就绪态改从 personLocal 派生;multipart 直传本就无需预跑 product-upload（图随请求直传服务端）。）
（§16.81 补记⑩:拆分声音按钮整行占满样式补挂（2026-11-28 用户截图反馈按钮缩成小条）——此前只加了 aroll-split-btn 类名没挂整行 CSS,补 `flex:1 1 100%; height:36px`（与提交生成任务/开始声音克隆同宽同高）。）
（§16.81 补记⑪:拆分声音按钮整行占满真修+文案标签生成成功显对号（2026-11-28 用户裁决「和下面的一样占满一行,已四次未改」+「对应的文案在生成脚本成功后要显示对号」）——补记⑩未生效根因:`.aroll-row` 一直是默认 block 容器,按钮上的 `flex:1 1 100%` 在非 flex 父级里是空操作（下方「提交生成任务」的 `.aroll-run-row` 是 flex 所以能铺满）;修=行容器自身 `display:flex` + 按钮 `width:100%` 双保险,删去与裁决相反的「常规尺寸不整行拉伸」旧注释。标签对号=CopywritingStoryboard tab 胶囊在 `sb.shots.length` 时名称前显绿字 ✓（判据=该份文案已有分镜;× 删除钮保留;标签条四步共用同显）。验证=media 251 用例绿（新增 3 条:标签对号 SSR 冒烟/ArollPausePanel 结构冒烟/行容器 flex+按钮宽 100% 源码契约）、typecheck 基线 8 零新增、dist/client.js 重建;浏览器实测（真实组件挂载量矩形）=拆分钮 398px=行宽=提交钮宽、同高 32,套回旧样式对照 169px。遗留=用户实际运行 Release Builder 打的 dir 包,须重新打包后目视确认。）
（§16.81 补记⑫:A-Roll 停顿段制服务端契约对齐——「从改到分镜外就没成功」真修（2026-11-28 用户报障+转交服务端修复清单三点「①流程第一步先跑一次 POST /digital-human/aroll（image+audio=整条口播+script_id）→主任务秒级完成→GET /storyboard/{id} 拿 aroll.segments;②逐段提交 stage=aroll_segment（非 aroll）;③响应键读 id,轮询 completed→result.material_id」;证据类①用户裁决+③第三方契约+④实测:服务端 10.118.47.54:8000 openapi 实时文本（imitate-milestone-20261014-322-g30b55afa-dirty）+只读任务账+带标记探针 2063-2065（独立临时脚本 script_6415e49d567e,已删,未触碰用户脚本））。根因两项同源:宿主发 stage='aroll'+arseq(1-based) 且渲染层只读 task_id——(a) 走成切分派发主任务分支:「aroll.source 非法」即败 #2058-2062,且主任务不豁免 §8 互斥→连发 409;(b) 服务端 POST /scheduled/tasks 实测回 {id,status,queue_position}（键=id,本版无 task_id）→「提交响应缺 task_id」;arseq 实为 0-based（契约文本+「段 0」记录）,且宿主 `if (p.arseq)` 把 0 当假值漏进整条模式分支。另两处实测坑一并修:(c) 整条模式主任务完成后服务端自动排入全部段任务——同段再提交生成第二份（探针 #2065 实证）→提交前查在途（GET /scheduled/tasks?status=running|queued）接入跟踪、已回写 material_id 的段直接取回;(d) 脚本保存=整份覆盖:载荷缺 aroll / voice_audio_id 即清空（探针实证 aroll→{}、voice_audio_id→0,带回即保留）→syncStoryboardsToServer/saveStoryboard 保存前 GET 详情经 attachServerAroll 带回。段窗口实测=aroll.segments[]{index,start,end,status[,error][,material_id]};生成速度实测≈52 墙秒/视频秒（1127-1128 成功任务:5s 段 4.4 分、9s 段 7.9 分）→单段窗口改 max(15 分,时长×75 墙秒)（旧固定 15 分会误杀 17s+ 段）,段任务运行中 progress 恒 0/logs=null→停滞判死仅在服务端给进度信号时生效。拆分改=整条模式（须先上传人物图,拆分钮门控同步）;用户裁决「提交任务上方信息重复,只保留上面部分」→拆分信息行+流程状态行合并为一行、删重复尾注。实现=宿主 channel-table server:arollGenerate 段分支;纯逻辑 copywritingMontageVoiceRefLogic 四函数（arollSegmentsFromScriptDetail/taskIdOfSubmitResponse/inflightArollSegTasks/attachServerAroll）;useShotMaterialGen splitArollVoice/generateArollSegments/arollSegSubmit 重写;Step3Voice attachServerArollBlock;ArollPausePanel 门控+信息行。验证=media 271/bundle 237 用例绿（新增 24 条:契约纯函数 9/宿主通道 4/拆分与逐段全流程 7/面板冒烟 2/同步源码契约 2）、typecheck 基线 8 零新增、lint 0 错;Release Builder 模式 3 打包实证见补记⑬。未决=真实口播端到端生成（探针用合成音在 WanVideoSampler 报错,属生成后端对垃圾输入的预期失败;契约面①②③均已实测通）待用户实机验收;未勾选的段服务端仍会自动生成（契约行为,客户端未做取消）。）
（§16.81 补记⑬:Release Builder 模式 3 打包实证（2026-11-28 20:49-20:58,`node build.js --unpack --keep=6`）:门禁全过（check:tintin/三方镜像/布局/tintin-bundle 237/media 271/browser）、5/7 产物校验全 ✔、归档 releases\0.2.2-rc.1-20261128-2049-dir（日志 build-202611282058-ok.log,未发布,--keep=6 不清旧包）;包内核对=宿主 channel-table `stage: 'aroll_segment'`、媒体包 dist/client.js 含 aroll_segment/attachServerAroll/sb-tab-done/`.aroll-row` flex、无 silencedetect 与旧尾注（对照 1923 包均无）;打包链未改动 market/AA/锁文件。另实测（证据类④）:应用媒体面配置的服务端为 https://tintinai.tocmcc.cn:443（~/.dsh-tintin/tintin/config.json media.serverUrl;与 10.118.47.54:8000 同后端,任务账一致）,但走公网线路仅≈11KB/s（478KB openapi 41.7s;ZeroTier 直连 10.118.47.54:8000 ≈5.3MB/s）——应用日志 20:06「口播音频上传 Request timeout/ECONNRESET」即此线路;契约①整条口播上传在该线路下会超时,实机验收前应把媒体面服务端地址切到 ZeroTier 直连（用户配置,未代改）。）
（§16.81 补记⑭:服务端接口修正后二次对齐——2049 包作废（2026-11-28 用户转交服务端修正「①独立逐段端点 /digital-human/aroll/segment;②干跑预览 /digital-human/aroll/rhythm-preview;③/scheduled/tasks 补 task_id 双键」+裁决「服务端已更新,再对齐检查一下服务端接口」;证据类①③④=10.118.47.54:8000 openapi 复扫（547→549 路径）+只读探针+真实宿主代码端到端探针 2067-2069）。复核抓到 2049 包缺陷:「提交响应缺 task_id」的直接原因不止键名——宿主 server:arollGenerate 段分支把 httpRequest 的 {data,status,headers,raw} 信封整包丢回渲染层（其它通道均取 res.data）,顶层无任何任务号键;上一版宿主用例的桩直接返回内层对象、未模拟信封,故未拦住。修=宿主 formPost（application/x-www-form-urlencoded）统一拆信封,非 2xx 错误带 status/detail;用例桩改真实信封形态并做反向验证（把拆信封改回整包返回→2 条用例变红）。客户端对齐最终形态:①「拆分声音」=干跑预览（只切分不生成不写库、不需人物图;preview 的 windows 与派发同算法同数据源,arseq=index 0-based）,服务端没有这条口播（400「缺口播音频」）时回落整条模式一次（需人物图）;②「提交」先整条模式切分派发一次（跳过条件:本会话已为这份口播派发,或服务端现状=aroll.audio_id=脚本 voice_audio_id 且与 tab 口播引用一致——tab 无引用时不信服务端态,防沿用旧口播切出的段）,派发后以服务端段清单为准（份数与预览不一致按服务端重建）;③逐段经独立端点 {script_id,arseq},派发后服务端已自动排队的段接入在途跟踪、已回写产物的段直接取回;「未切分」=脚本 aroll 块被其它端整份覆盖保存→提示重新提交并清派发标记;失败路径统一复位忙态。验证=media 281/bundle 242/shared 27 用例绿、桥面与 tintin 门禁一致、lint 0 错、typecheck 基线 8 零新增;真实宿主代码端到端探针 7 项全过（预览未预置→400 指引/预览已预置→windows/整条派发→task_id+主任务秒级 completed/逐段未派发→400 指引/逐段已派发→task_id,均顶层无信封残留;探针任务 2068-2069 即取消、临时脚本 script_44a8109f809c 已删）;Release Builder 重打包实证见补记⑮。未决=真实口播端到端生成待用户实机验收;未勾选的段服务端仍会自动生成（契约行为未变,客户端未做取消）。）
（§16.81 补记⑮:重打包实证（2026-11-28 22:23-22:27,`node build.js --unpack --keep=7`）:门禁全过（check:tintin/三方镜像/布局/tintin-bundle 242/media 281/browser）、5/7 产物校验全 ✔、归档 releases\0.2.2-rc.1-20261128-2223-dir（日志 build-202611282227-ok.log,未发布）;包内 dsh-tintin-bundle/lib/channel-table.js、dsh-tintin-shared/lib/server-proxy.js、dsh-tintin-media-bundle/dist/client.js 与仓库源 sha256 逐一相同（=补记⑭端到端探针所验的同一份代码）;2049 包（补记⑬）因宿主信封缺陷作废,仅 2223 包可用于实机验收。）
（§16.81 补记⑯:生成的 A-Roll 不入素材库——服务端 2026-11-29 契约变更的客户端对齐（用户转交服务端清单「客户端要不要改:要」;证据类①用户裁决+③第三方契约+④实测:服务端 10.118.47.54:8000 `/guide`「A-roll 生成」④ 与 stage=aroll ⑤/⑤b、openapi 新端点 `GET /api/storyboard/scripts/{script_id}/aroll/file/{name}`、只读探针 script_cb7acac9e73a+段任务 2083/2084,未建任务未改数据）。契约=生成的 A-roll 落脚本目录 A-roll/{sid}/ 不入素材库:aroll.material_id / aroll.segments[i].material_id / 任务 result.material_id / meta.aroll_preview.material_id 恒 null,引用改走 material_path（相对路径 /api/storyboard/scripts/{sid}/aroll/file/{full.mp4|rhythmNN.mp4}?v={hash8},NN 两位从 00 起）;取文件接口支持 Range（实测 206 content-range bytes 0-1023/632130、video/mp4）,未生成 404 {"detail":"文件不存在"};实拍直绑 source=material 与旧已入库 A-roll 仍是素材库引用。客户端断点=段任务 completed 只认 result.material_id→拿到 null 即报「生成完成但缺产物」;段清单 done 段不再被识别为「服务端已有产物」;仿视频页预览用 aroll.material_id 拼 /material/serve。实现=新增零依赖纯逻辑 arollProductRefLogic（arollRefOf 引用归一:material_path 优先、material://N 拆 id、material_id 兜底/arollProductUrl 取回地址/arollProductError 形态不符显式报实值/arollLocalFileName 生成段=服务端文件名+内容哈希如 rhythm00_9018eb0e.mp4、素材库引用沿用按 id 命名/arollPreviewUrlOf）;copywritingMontageVoiceRefLogic 段清单带 materialPath+file、arollTrackFromScriptDetail 改读服务端 aroll 块（权威）并回落根字段 aroll_material_id、实拍直绑不恢复;useShotMaterialGen 停顿段链（arollBuildSegs/直接取回/completed 取 result.material_path 再回查段清单/arollSegDownload）与整条 generateArollWhole 改走引用;Step3Voice 跨机恢复按引用取回;仿视频 ImitationVideo 预览改 arollPreviewUrlOf(record.aroll, record.meta)（imitationVideoLogic 的 arollPreviewUrlFrom 退役,ArollBlock 补 material_path/file 类型）。时间轴/剪映草稿侧=A-Roll 轨尚未接入导出（待停顿段制装配）,设计为本地文件 segments[].local,无相对路径进引擎。验证=media 313 用例绿（新增 22 条:纯逻辑 12/段清单与恢复侧 5/编排链 5;旧 material_id 用例零改动通过=旧数据兼容面）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿;真实宿主代码端到端探针（createHttpRequest+server:downloadResult）=实测 material_path 取回 632,130 字节 ftypisom、未生成段显式 404 不落空文件。服务端侧观察（可反馈）=①非法脚本 ID 实测 404「文件不存在」（文档写 400）;②1128 探针旧 A-roll 素材 811501-811503 现查无（404「未指定素材」）,/material/serve 本身正常（现存素材 814058→206）;③done 段可残留上轮失败的 error 文本（产物有无只看引用）;④最新 200 条脚本无整条 full.mp4 样本。未决=真实口播端到端生成后目视验收「预览能播、能拖动」与整条 full.mp4/meta.aroll_preview.url 实测（服务端请求项）;仅工作区改动,未热刷/未打包。）
（§16.81 补记⑰:客户端卡在第 5 段不再取任务结果——真修 + 每段固定 25 分钟超时 + 任务列表显示执行时间（2026-11-29 用户报障「客户端一直卡在第 5 个,服务端说已返回十几个但客户端没取到,为什么停止取任务结果了;每个任务的超时是 25 分钟,取到后就是下一个任务」;证据类①用户裁决+④实测:运行包 0.2.2-rc.1-20261129-1641-dir 进程路径（铁律 17）+ 客户端日志 `%APPDATA%/TinTin/logs/{dsh-2026-11-29.error.log,host/dsh-2026-11-29.*.log}` + 服务端时间线（脚本 script_7c56da271bc5,11 段））。根因=一次网络抖动打死整个执行器:第 1-4 段每段完成后 1 秒内取走文件（走 1129 新取文件接口,契约对齐实机成立）;第 5 段（任务 2090）第 9 次 GET /tasks/unified/2090（18:20:55 发出）于 18:21:03 宿主 `http ✗ … ECONNRESET` → ipc server:get 抛 → 桥 502 → 渲染层 `Uncaught (in promise) Error: read ECONNRESET`;段轮询循环的 `await tasksUnifiedItem` 无任何容错,异常逃逸出 generateArollSegments——arollSegsBusy 永不复位（无 try/finally）、按钮永转、第 5 段永停「生成中」、无报错,此后再无请求（服务端记到的最后一次=18:20:52）;21 秒后错误上报自己 ETIMEDOUT,证实时段网络确实抖动。服务端此后照常做完第 5-9 段（各 5.6-10.7 分钟）,客户端一个没取。实现=①状态查询失败按瞬态处理（口径同 useServerTask 2026-10-13 用户裁定「轮询遇 5xx/网络错误=瞬态,重试而非停在旧态」+1124 重构）:1.5× 退避 3s→4.5s→6.75s→10.1s…上限 30s,成功即回 3s;仅 4xx（任务确实没了）即时判该段失败;放弃线=本段 25 分钟窗口,到点如实标注「末 N 次状态查询失败,任务实际状态未知」;②执行器主体整体包进 try/catch/finally——任何未预期异常落流程失败态并给可行动文案,忙态由 finally 统一复位;下载通道桥接层抛错只判该段失败不逃逸;③超时收敛为单一规则:每段固定 25 分钟（AROLL_SEG_WINDOW_MS,自开跑起算、queued 不计时）,到点请求取消+判超时+转下一段——原「max(15 分,段时长×75 墙秒)」与「10 分钟无进度信号判死」两条口径一并废止;④任务列表逐段显示执行时间（用户要求）:ArollSegTask 增 startedAt（首次观测到开跑,与超时窗口同锚）/elapsedSec（完成或失败时定格）,执行中随 arollSegClock 秒针实时跳、完成/失败显耗时、未开跑（排队/待生成/服务端已有产物直接取回）不显示;信息行追加「已执行 m:ss（超时 25:00）」;查询失败期间流程消息显示「状态查询失败,正在重试（连续 N 次）」。验证=media 321 用例绿（执行器用例 29→36:ECONNRESET 退避恢复且节拍钉死 3000/4500/6750/10125、4xx 即时失败、查询失败到窗口的超时如实文案、下载抛错不逃逸且续跑下一段、排队不起锚、执行时间纯函数,旧时长缩放窗口用例改写为固定 25 分钟;面板冒烟新增计时显示 1 条）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。现状=1641 包仍卡（执行器状态在内存;重启客户端后重新「拆分→提交」即可:已完成的段直接取回、在途/排队的段接入跟踪,不重复生成）;修复需重新打包/热刷后生效。遗留=同族隐患:逐镜 AI 生成 runner（generate）轮询抛错会即时判该镜「生成失败」且不取消服务端任务,切分派发主任务轮询抛错会中止整轮——均不会卡死但有损,未在本次范围。）
（§16.81 补记⑱:客户端失败必取消服务端任务 + 参考声音缓存 + 删除不存在的内置地址兜底（2026-11-29 用户三连报障/裁决:①「失败还不取消不会造成阻塞吗」②「批量克隆失败 Request timeout,原来的声音克隆还是好的怎么又坏了」③「server.url 只在媒体地址留空时才作为全局兜底,不要设置不存在的地址作为兜底,配置什么就是什么」;证据类①用户裁决+④实测:进程路径 releases/0.2.2-rc.1-20261129-1954-dir（铁律 17）、宿主日志 20:11-20:13、三条线路 curl 实测）。①失败必取消（补记⑰遗留收口）:新增 cancelServerTask 统一助手+POLL_BACKOFF_MAX_MS;逐镜 AI 生成（generate）任务号提到外层跟踪 serverSettled 标记——状态查询改瞬态退避重试,4xx/排队超时 24h/未预期异常等未到服务端终态的失败一律取消并回显「已取消服务端任务（…）」,停止/超时既有取消保留;切分派发主任务（arollDispatch）同样:查询失败退避重试、停止/超时/4xx/异常全部取消（此前 void 吞掉）;整条 A-Roll 流程异常中断补取消;段执行器外层兜底 inflightSegTaskId/inflightSegSettled——内层取消请求自身抛错逃逸时外层仍取消在途段。服务端已报终态则不重复取消（避免无谓请求）,用例钉死。②参考声音缓存:克隆前要下载参考样本,旧实现每批重下、固定 30s 超时、无重试——1129 实测媒体地址 https://tintinai.tocmcc.cn 该样本 20s 只回 7.8KB（≈392B/s）,一次 Request timeout 即整批「批量克隆失败 Request timeout」,TTS 一段都没开始。改 createRefAudioCache（voice-ipc 导出,index.js montageDeps 注入 resolveCacheDir——注意 TDZ:montageDeps 在前、resolveCacheDir 在后,必须惰性注入 ()=>resolveCacheDir(),首版直接传引用致 4 条 settings-recovery 用例 ReferenceError,已修）:本地文件 > <缓存目录>/ref_samples/<sample_id|url-hash>.audio 缓存 > 下载（120s 超时+重试 2 次,退避 2s/4s）,成功即落盘长期复用,失败给可行动文案且不落空缓存。③删除不存在的内置地址兜底:server-proxy 解析链第 4 档硬编码 http://192.168.111.31:8000（实测 http=000 不可达）→ 改返回空串;createHttpRequest 对相对路径+空 base 显式 reject「未配置服务端地址:请在该工具的『服务设置』里填写」;first-boot 播种默认同值删除（只在旧客户端配置取到真实地址时播种）;fixOutputUrl 既有 base&& 守卫已安全。口径澄清（本人上一轮表述错误,已纠正）:媒体工具用本工具「服务设置」里的地址,全局地址只在留空时兜底;错误文案原先写了具体地址=指错路,已删（用例断言文案不含任何 IP:端口）。验证=bundle 249/shared 27/media 331 用例绿（新增参考声音缓存 6 条:缓存复用/绝对地址/本地优先/瞬态重试/全败文案/空响应;bridge 新增未配置地址显式报错 1 条;执行器失败必取消 10 条）、lint 0 新增错（既有 no-dupe-keys digitalHuman 与 unused imports 属工作区存量）、check:tintin 绿;plugin-desktop-tintin 的 10 条失败=打包版本断言（期望 0.2.1-rc.1、实际 0.2.2-rc.1）,与本批改动无关。用户侧动作:在媒体工具「服务设置」里把地址改成可直连的（10.118.47.54:8000 实测 4.1MB/s;192.168.111.31:8000 不通）,改完首次克隆会把样本缓存到本地;需重新打包/热刷后生效。）
（§16.81 补记⑲:TTS「服务端成功、客户端失败」——瞬态判定修正（2026-11-29 用户报障「服务端明明成功了你还在转,到底是不是改 A-Roll 改错的」+服务端凭据「客户端 3 次克隆全部 completed、HTTP 全 200」;证据类④实测:客户端宿主日志 21:01-21:11 + 三条线路 curl）。结论:与 A-Roll 无关（失败点=POST /indextts/tts,useShotMaterialGen 不在克隆链路）,也与文案风格无关——是媒体地址线路:tocmcc 公网线实测同一响应 105 秒收 599,084B（≈5.7KB/s）,慢时 392B/s（600KB 需 25 分钟）,同期 GET / 与 /skills 亦 Request timeout;直连线 10.118.47.54:8000 实测 4.1MB/s。客户端侧真 bug=postTts 的瞬态判定只认 isExpectedOfflineError（带 errno 的 code）,漏掉 httpRequest 的纯消息 'Request timeout'（响应体未收全）——该错误被当确定性错误直接抛出、不重试,于是服务端任务 completed 而客户端立刻报失败。修=新增导出 isTransientTtsError（Request timeout/socket hang up/ECONNRESET/ETIMEDOUT/EPIPE/ENETUNREACH/EHOSTUNREACH/ECONNREFUSED,兼容 code 与 message 两种形态）,postTts 判定改 isExpectedOfflineError||isTransientTtsError,重试走既有 health 轮询；三次仍失败的文案改为「服务端可能已完成合成,但客户端未能收取响应（该地址线路过慢或中断）;请在本工具『服务设置』改用可直连地址」（不写任何具体 IP）。验证=bundle 252 用例绿（新增瞬态判定 3 条）、gate 绿、lint 0 错。用户侧动作同补记⑱:媒体工具服务设置改直连地址;修复需重新打包/热刷。）
（§16.81 补记⑲补记:按用户纠正——诊断只以「配置的地址」为准,不拿别的地址当结论（2026-11-29 21:20-21:25 实测 https://tintinai.tocmcc.cn/ 本身）:参考样本 494,077B 连测 3 次=①90s 只收 7,864B（87B/s,中途停滞）②82.6s 收全（5,980B/s）③90s 只收 106,168B（1,179B/s,停滞）;/indextts/health 连测 5 次=0.24/0.30/0.58/1.54/17.43s;POST /indextts/tts 空体 422 用时 2.1s。结论修正:该地址**可达**（小请求正常）,但**大响应（数百 KB）吞吐 0.09–6 KB/s 且中途停滞**——克隆产物约 600KB,客户端常在 180s 内收不全 → 服务端 completed 而客户端报失败。客户端可控手段=连接类错误重试（补记⑲已加）+ 失败文案点明「服务端可能已完成、客户端未收取」;线路本身容量/稳定属服务端侧。)
（§16.81 补记⑳:生成分镜前必须先克隆声音（2026-11-29 用户裁决「文案智剪时，在生成分镜脚本前要先交克隆声音，因为声音定了后分镜的时间才准。原来的分镜不准」）。根因=镜头 duration 原由 LLM 按经验估，与已克隆口播的真实时长脱节。实现=①纯逻辑 storyboardVoiceGate（缺 voiceWav 或 voiceDurSec<=0 即阻断，点名缺声音的文案，指路「2. 口播配音」）；②buildCopywritingStoryboardPrompt 增第三参 totalDurationSec>0 时写入硬性规则「各镜 duration 之和=实测总时长 ±0.5s」；③fitShotDurationsToTotal 解析后等比缩放各镜时长使总和精确等于实测时长（每镜保底 0.5s、舍入漂移补末镜、不改入参）；④接线=批量 genStoryboardsForTabs 与单稿 genStoryboard 都在生成前过门控，写入前 fit；单稿无 tab（仅全局草稿）时先装载为「仅文案」标签并提示去克隆；新建 tab 继承同旁白的已克隆声音（免重复克隆）；⑤界面=「✨ AI 生成分镜脚本」缺声音时禁用 + 按钮下橙色说明行。验证=media 346 用例绿（新增 tintin-storyboard-voice-gate 14 条；storyboard-llm 4 条既有用例改按新前置构造并新增「缺声音零 LLM 调用」1 条）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。注=已装载但缺声音的旧 tab 需先补克隆才能生成分镜（预期行为）。)
（§16.81 补记㉒:步骤重排——声音克隆前移到第①步、分镜脚本独立成第②步（2026-11-29 用户裁决「把图2右侧放到图3红框位置，第一步改为文案口播，下一步改为分镜脚本；完成声音克隆后进入下一步，第②步就是画幅+生成分镜；第三步视频素材逻辑不变」）。动因=①分镜时长须按已克隆声音的真实时长（补记⑳门控）②旧序「先分镜后克隆」倒置③更硬的死锁：第①步下一步要求已有分镜、生成分镜要求已有声音、声音UI只在第②步且步骤条不能前跳——全新会话走不通。实现=①骨架 CopywritingMontage.vue:STEPS 改「1. 文案口播/2. 分镜脚本/3. 视频素材/4. 包装交付」；面板映射 step1→新建 CopywritingStoryboardPanel；悬浮底栏门控改「①→② 需有脚本标签且每份文案已克隆声音（copyVoiceReady 复用 storyboardVoiceGate）」+「②→③ 需 hasSplitStoryboards」；go() 移除 i===1 的 enterStepVoice（voiceRows 由 enterStep4 的 ensureVoiceRows 自愈），字体/字幕样式预载移到 i===3；watch(step) 的 loadRefSamples 改 v===0。②第①步 CopywritingStep1Panel:分镜组件改 tabsOnly（保留标签条/基本信息/可编辑文案/克隆声音条，隐藏分镜卡、画幅与生成按钮、收起钮与余量提示），下方挂新建 CopywritingVoicePanel。③声音面板抽取 CopywritingVoicePanel.vue（批量声音克隆/克隆范围选择/设置声音克隆/A-Roll/上传样本），旧 CopywritingStep3Panel.vue 删除（仅被 shell 引用，已核实）。④A-Roll 零镜建档：声音/A-Roll 前移到第①步后标签通常还没有分镜，syncStoryboardsToServer 对零镜 tab 跳过（防刷库）→ scriptId 恒空、A-Roll 拆分/派发会稳定失败。新增 ensureTabScriptRecord（Step3Voice，payload 构造与同步同源）+ useShotMaterialGen 注入 ensureScriptId，在 splitArollVoice/generateArollSegments 缺 scriptId 时按需建档（服务端 ScriptIn 仅必填 topic、shots 无 minItems——openapi 实测，零镜脚本合法）。⑤文案：门控指路改「1. 文案口播」；Storyboard 空态/上限提示/收起钮/门控提示行在 tabsOnly 下不渲染；Step4 BGM 空态指路改「2. 分镜脚本」。验证=media 359 用例绿（新增步骤重排渲染面 2 条：第①步有克隆/A-Roll 无分镜卡与生成按钮、第②步有画幅+生成+分镜卡无克隆面板；A-Roll 门控用例改钉「缺声音拒、缺 scriptId 按需建档后继续」；悬浮导航门控用例改钉新两段门控）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。未处理（本轮探查发现、与本需求独立）:①syncStoryboardsToServer/saveStoryboard/syncArollRhythmPreset 三处载荷 ratio 写死 vertical，横屏脚本经同步后服务端口径变竖屏；②sourceNarrative 只在建 tab 时写，重新生成分镜后「分镜基于旧版文案」徽标不自动消失。)
（§16.81 补记㉓:声音克隆改走服务端 script_id 绑定（2026-11-29 服务端接口变更+用户裁决「克隆成功后要能把声音 id 传给脚本，服务端声音和脚本绑定」）。契约核实（10.118.47.54:8000 openapi + /guide 实测）：IndexTTSRequest 新增可选 script_id；传且脚本存在 → 音频自动入库 + 回写脚本 voice_audio_id/voice_dur_sec（时长服务端读库）；脚本不存在 → 404 生成前拒绝；不传 → 旧行为；二进制响应 audio_id 在 X-Audio-Id 头（json 或头内含 duration/script_id/shots_total/diff/match/needs_regenerate，diff>0.5s → match=false 建议重生成分镜但不拦）；入库/绑定失败声音照常返回并带 audio_bind_error。实现=①宿主 voice-ipc：postTts 回传 headers；synthesizeItem 读 X-Audio-Id/X-Audio-Bind-Error 并返回 {audioId,audioBindError}；voice:cloneBatch 逐任务按 t.scriptId 注入 script_id（同批多脚本不串），返回 audioIds/bindErrors；带 script_id 时禁用客户端分句拼接（服务端已能按预算切分，逐句请求会各自入库并只把最后一段绑到脚本）。②渲染层 cloneAllTabVoices：克隆前对每个 tab 先 ensureTabScriptRecord（零镜建档；失败点名并中止整批）；任务随带 scriptId；完成后从 audioIds 回写 tab.voiceAudioId、绑定失败/时长与既有分镜差>0.5s 各给可见提示（不阻断）；删除 uploadTabVoiceWav 与 uploadClonedVoicesThenSync（不再调 /audio/library/upload）。③global.d.ts 补 voiceCloneBatch 的 scriptId/audioIds/bindErrors 类型。验证=bundle 256（新增 tintin-voice-script-bind 4 条：script_id 逐条注入、X-Audio-Id→audioIds、无 scriptId 不带字段、绑定失败原文；宿主接线源码契约）、media 354（新增 tintin-montage-voice-binding 5 条渲染层接线契约）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。流程现状=文案 →（克隆前置）按需 POST /api/storyboard/scripts {topic} 取 script_id → POST /indextts/tts{…,script_id} 服务端入库并回写脚本 → 分镜按 voiceDurSec 定时长并保存 shots → A-Roll 用脚本 voice_audio_id。注=建档时机取「克隆前按需建档」而非「文案生成瞬间」——2026-11-29 用户确认：「真正在声音克隆时才建档，因为可能更新文案，只有声音克隆才确认文案」。推论：文案反复改不会产生空脚本；改文案后重新克隆会按新文案建新脚本（旧空脚本留在脚本库，需要时可手工删）。若将来要求文案生成即建档，改挂 confirmVoiceoverCandidates/appendManualCopy 即可，但须同时处理候选稿刷库问题。)
（§16.81 补记㉔:克隆声音播放条下移到脚本基本信息行下方（2026-11-30 用户裁决「把克隆声音及播放这一行移动到脚本里的基本信息下面一行，因为声音是和这个脚本绑定的」）。实现=CopywritingStoryboard.vue：原顶置（tab 条上方、文案框后）的 sb-voice-row 移到「分镜脚本：共 N 镜…」基本信息行之后，仍在 !sidePanel 分支内（sidePanel 各步的右栏声音组不变），随标签切换、不受分镜卡收起控制；tabsOnly（第①步「文案口播」）同样生效——声音紧贴其所属脚本。验证=media 355 用例绿（新增放置回归 1 条：按结构类锚定 sb-tabs < sb-meta-big < sb-voice-row，因「克隆声音」字样也出现在文案框 tip 里不能按文本定序）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)
（§16.81 补记㉕:A-Roll 段列表计时口径与对号位置（2026-11-30 用户裁决「红框里的是总时长，每个任务超时 25 分钟；每个任务的用时在每个任务列表里；成功后对号放到列表的最右边」）。实现=①useShotMaterialGen 新增 arollSegRunStart（startSegClock 时置为整轮起点），面板据此算「总时长」：运行中=now−整轮起点实时跳，结束后=流程 elapsedSec 定格；信息行文案由「已执行 <当前段>（超时 25:00）」改为「总时长 <整轮>（每段超时 25:00）」（红框数字=总时长，单段 25 分钟超时口径不变）。②每行单段用时沿用 startedAt/elapsedSec（补记⑰）。③状态列不再带 ✓（「✓ 已生成」→「已生成」），成功对号改为行末 .aroll-seg-check（margin-left:auto 钉最右，绿色）。验证=media 355 用例绿（面板计时用例同步改钉：总时长 3:21（每段超时 25:00）、状态「已生成」+ 行末 ✓ 结构断言）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)
（§16.81 补记㉖:第②步生成分行上移 + 默认展开分镜（2026-11-30 用户裁决「第二步生成分镜脚本所在行放到脚本的上面一行，而且默认生成后是展开脚本」）。实现=①CopywritingStoryboard：sb-actions（画幅比例 + ✨AI 生成分镜脚本）与声音门控提示从脚本内容底部整体移到分镜标签行上方（顺序=生成行 → 标签条 → 基本信息 → 克隆声音 → 分镜卡）；②展开态默认：watch([mode, tabsOnly], immediate) 中 edit 且非 tabsOnly 即置 storyboardShotsExpanded=true（第②步进入即展开，生成成功后同样保持展开；tabsOnly 第①步无分镜卡不参与），生成回调（批量 genStoryboardsForTabs / 单稿 genStoryboard）写完 shots 亦置 true。验证=media 355 用例绿（第②步用例改钉「默认展开即渲染逐镜编辑面」+「生成行在标签行上方」；两条收起态用例改写为「edit 默认展开 / tabsOnly 无分镜卡、无生成行、无批量补全提示」；标签对号与收起钮用例改用 lastIndexOf 避开上方门控提示里重复出现的标签名）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)
（§16.81 补记㉗:生成分镜前先选脚本（2026-11-30 用户裁决「在生成分镜脚本时，要选择哪个脚本，因为跳转过来时，上一步可能有多个脚本」）。实现=①生成入口扩展：genStoryboard(ratio, opts?:{tabIds?:string[]})——传 tabIds 即只对勾选且旁白非空的脚本生成（已有分镜的脚本就地重新生成），空集合点名「未选择脚本」；不传保持旧路径（待补全批量 / 激活脚本）。②界面：第②步「✨ AI 生成分镜脚本」按钮改为打开「选择要生成分镜的脚本」弹窗（同克隆范围选择形态：列表列字数/已有分镜/当前/缺声音标记，缺省勾当前脚本、无激活时勾第一份，可多选，footer 已选计数 + 取消/开始生成）；确认后按勾选 id 生成。③声音门控口径随之调整：按钮只在「没有任何脚本已克隆声音」时禁用（此前按自动推导目标判定，多脚本时会误禁），具体某脚本缺声音由确认后的批量生成点名拦截（用户可取消勾选）。验证=media 357 用例绿（新增生成选择接线契约 2 条：tabIds 路径与弹窗文案/标记；旧门控断言改对 copyTabs）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)
（§16.81 补记㉘:第②步口播文案下移并默认折叠（2026-11-30 用户裁决「第二步的口播文案在第一步确认后已经绑定到脚本，所以要显示到脚本基本信息下面、克隆声音上面，默认折叠」）。实现=CopywritingStoryboard：edit 全量态（第②步）不再在顶部渲染大文案框，改为「基本信息行 → 口播文案（折叠头：展开/收起按钮）→ 克隆声音 → 分镜卡」；默认折叠（copyExpanded=false），展开后就地编辑（v-model activeNarrative）；第①步 tabsOnly 保留顶部可编辑文案框（那里是文案主编辑区）。验证=media 357 用例绿（第②步断言改为：有 sb-copy-fold + 「展开文案」按钮、无 sb-copy-edit 顶部框、折叠块位于基本信息之后；含声音的放置用例补「基本信息 < 折叠块 < 克隆声音」顺序断言）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)
（§16.81 补记㉙:第④步文案同样下移并默认折叠（2026-11-30 用户裁决「在第四步文案的显示也是这样，放到基本信息下面，默认折叠」）。实现=CopywritingStoryboard 折叠块条件扩为「非分栏 && 有旁白 &&（edit 非 tabsOnly 或 fx/material 非分栏）」：edit=展开后可编辑 textarea；fx=展开后只读全文（白底块、保留换行、限高滚动）；顶部旧只读「文案：…」行删除；material 分栏态仍由右栏「口播文案及声音」组承担，不重复渲染折叠块；voice 态无文案块。验证=media 357 用例绿（非编辑态用例改为：material 分栏右栏有文案、无折叠块；fx 有「口播文案」+「展开文案」、无顶部只读行、折叠块位于基本信息之后；voice 三者皆无）、
（§16.81 补记㉚:两项既有缺陷修复（2026-11-30 用户裁决「修复」——承接补记㉒遗留清单）。①脚本载荷 ratio 写死 vertical：syncStoryboardsToServer/saveStoryboard/syncArollRhythmPreset/ensureTabScriptRecord 四处均写死 `ratio: 'vertical'`，横屏脚本同步到服务端会被记成竖屏。修=opsStoryboardLogic 新增 ratioOfLayout（vertical→9:16 / horizontal→16:9，服务端 ratio 口径=RATIO_OPTIONS）与 layoutOfRatio（回填用），四处载荷改 `ratio: ratioOfLayout(tab.layout)`；applySelectedScript 应用服务端脚本时把 detail.ratio 回填 tab.layout（否则 16:9 脚本再次保存又变竖屏）。②「分镜基于旧版文案」徽标常亮：sourceNarrative 只在建 tab 时写，重新生成分镜后不刷新。修=批量 genStoryboardsForTabs 与单稿 genStoryboard 生成成功后均把 sourceNarrative 置为当前 narrative.trim()（徽标=两值不等，随之消失）。验证=media 361 用例绿（新增 5 条：ratioOfLayout/layoutOfRatio 映射与异常回落、四处载荷源码契约、应用脚本回填 layout、两条生成路径刷新 sourceNarrative、批量生成行为断言 sourceNarrative=旁白）；typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)
（§16.81 补记㉛:AI 批量生成中途取消勾选只取消未提交任务（2026-11-30 用户报障「AI生成时取消选择，应该只能取消没有提交的任务；右边任务个数同步变成两个后，任务也应该取消，但现在仍按第一次选择的 3 个任务生成」）。根因=batchGenerateAI 启动时把 markedShotIdxs 快照成队列，中途取消勾选对队列无效；右侧计数（batchProgressOf 实时按勾选统计）会变小，与实际提交数脱节。修=①每步提交前按实时勾选复核（new Set(markedShotIdxs(activeShots(),'ai'))），未提交且已取消 → 跳过并计入 skipped，结尾文案追加「N 镜已取消勾选，未提交」；已提交的镜不受影响（生成状态由 stopFlags/停止按钮控制）。②AI 轨勾选框在生成中禁用（:disabled=shotGenActiveOf(i,'gen')，title 说明「正在生成，不能取消勾选」）——保证「只能取消未提交的任务」。验证=media 362 用例绿（新增 1 条：三镜批量、第一镜生成中取消第三镜勾选 → 只提交 2 镜、第三镜无产物、文案含「1 镜已取消勾选，未提交」）、
（§16.81 补记㛜:导出草稿 A-Roll 自带音轨被静音——真修（2026-11-30 用户原则「A-Roll 应该保留声音，因为口型对齐」）。排查=客户端确实在删：Step4Final 导出固定 `muteVideoAudio: true`（2026-11-28 按镜制退役时的整片静音口径），且 trackKind 推导只认 gen/stock、`serverPath=track:aroll` 的 A-Roll 补位行被误判成 material——既没进 A-Roll 轨/口型保护，也被整片静音吃掉。修=①trackKind 增 `sp.startsWith('track:aroll') ? 'aroll'`（A-Roll 行归 A-Roll 轨，同时 applyVoiceCoverFit 的 aroll 分支与导出器口型保护生效）；②逐段静音 `muteVideoAudio: segsReady.map(sg => sg.trackKind !== 'aroll')`——A-Roll 保留自带音轨，B-roll 段仍静音由旁白覆盖；③防双声：新增纯函数 voiceGapsAroundAroll（[0,旁白时长] 减去 A-Roll 覆盖窗口，返回带源偏移的补段），口播轨按窗口切段，A-Roll 全片覆盖时旁白轨为空；导出器 voice clip 支持 srcStartUs → source_timerange.start（内联表达式，保持行数基线不动）。验证=bundle 256 / media 369 用例绿（新增 7 条：voiceGapsAroundAroll 四例（无覆盖/全覆盖/中间切开/多窗口重叠越界）、导出源码契约三例（aroll 轨识别、逐段静音、窗口切段+源偏移））、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿（导出器行数守住 2230 锁）。typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。)
（§16.81 补记㉑:已生成 A-Roll 时允许生成剪辑方案（2026-11-29 用户报障「已经生成 A-roll 的情况下可以生成剪辑方案」——点「生成剪辑方案」被拦「以下分镜未绑定任何视频素材（素材/AI生成/在线搜索/A-Roll 至少一项）…第 1、4、5、6、7、8、9 镜」）。根因=A-Roll 自 1128 起为 tab 级整体轨（停顿段制），不参与逐镜 resolveShotTrack，而预检仍按「每镜至少一条轨」判定，且提示文案仍把 A-Roll 列为逐镜选项（旧口径残留）。实现=①纯逻辑 arollBaseAvailable（整条 local 或任一分段有本地产物）与 arollClipPieces（取 A-Roll 在镜时间窗[口播时间轴]内的片段：有分段→逐段求交集拆分、只有整条→按窗口直裁；无产物/窗口非法→空）；②预检只对无 A-Roll 整体轨的分镜做逐镜检查，文案改为「且没有可补位的 A-Roll 整体轨」；③方案组装缺 B-roll 的镜用 A-Roll 片段补位（synthetic 行 serverPath=track:aroll、clipLocalPath=片段文件、startSec/endSec=文件内裁剪），窗口按 voiceScale 对齐口播时间轴，覆盖不到则该分镜显式失败；④出方案后提示「N 镜由 A-Roll 补位」；⑤面板 tabsAllBound 与 tabs 传参同步带 arollTrack。验证=media 357 用例绿（新增 tintin-montage-aroll-fill 11 条:可用性判定/整条裁窗/分段交集/跨段拆分/回落整条/空窗口/接线源码契约）、typecheck 基线 8 零新增、lint 0 错、check:tintin 绿。注=A-Roll 补位行参与方案与导出（与 AI生成/在线搜索 轨同为合成行），导出叠层插播的 A-Roll 专用装配仍属后续项，不影响本需求。

（§16.81 补记㛝:视频所有轨道都不静音（2026-11-30 用户裁决「还有视频所有轨道的声音都不删除」）。实现=Step4Final 导出 muteVideoAudio: false：A-Roll 口型音轨、实拍素材原声、在线搜索原声全部保留；旁白轨仍按 A-Roll 窗口切段避免与 A-Roll 自带声叠音。验证=media 369 绿、typecheck 基线 8 零新增、check:tintin 绿。）

- **§16.82 视频剪辑默认智能体=TinTin智能体，设置页名册补回自有行（2026-12-04 用户裁决「默认的如果是连接到TinTin服务器的就叫TinTin智能体，不要叫这个deepseekharness，其它的智能体还保持可以显示并连接，只是默认的为TinTin智能体」;取代 §16.43③ 与 2026-11-01「deepseek 置首=默认」的排序口径）**: 两处根因一起修。①**宿主名册排序**=main-hook filmAgentRows 把 tintin-agent(服务端模型链路,连接 TinTin 服务器)置首、DeepSeek Harness(客户端 dsh 链路)置后——聊天名册口径「首个 shown+ready 行即默认」,设置页与聊天选择器共用该名册,行序即默认序;两行都保留,DeepSeek Harness 仍可显示/连接/切换(其已知边界不变:需客户端自己的 DeepSeek 凭据,§16.44)。②**设置页整行丢弃的根因**=官方 Studio 设置页 AgentsSection 按官方 id 白名单(OWN)过滤名册行,tintin-agent 不在其列 → TinTin智能体行自 2026-10-30 起在设置页从未渲染过(用户截图实证:设置→智能体只剩「DeepSeek Harness 已连接」)。修=vendored openfilm-shell-src 三处补丁(对齐 §16.47 聊天侧同源先例):host.ts HostAgentId 联合补 `tintin-agent`(类型不认识=组件按未知 id 丢弃)、AgentsSection OWN 名单计入 tintin-agent + MORE_ORDER 置 0(隐藏行「还可以接入的智能体」里也排最前)、provider-marks AGENT_MARK `tintin-agent:'openfilm'`(行图标与聊天 ModelPopover BrandLogo 同款口径)。③**shown 按行记忆**:filmAgentsShown 由单一全局布尔改 per-id Map——旧实现关掉任意一行会连带隐藏另一行(设置页开关与聊天显隐共用一份),与「其它的智能体还保持可以显示并连接」相悖;OPENFILM_AGENT_SET_SHOWN 按 payload.id 落账,缺省 true。④shell 重编(openfilm-shell build.mjs,vite 构建过+overlay 落 vendored editor dist)。测试=新增 film-agent-roster.spec 5 条(行序默认/名称/per-id shown/OWN+MORE_ORDER/HostAgentId/AGENT_MARK 源码契约)+film-acp.spec 14 过;lint 0 错;typecheck 零新增红(既有 package-dir.spec TS6133 为改动前已存);check:tintin 除本条 doc-sync 外全绿(登记后复跑收口)。生效=重启客户端(设置页 chunk 随 shell dist 重载,名册随主进程 lib 重启)。

- **§16.83 OpenFilm 0.4.0→0.5.5 升级（2026-12-12 用户指令「原视频剪辑同步已经更新到0.5.5版本…集成的视频剪辑进行更新，并对我们的定制的保留」）**: 集成版本随升到 0.5.5,TinTin 定制逐项保留并重新登记锚点。证据类=①用户指令(升级+保留定制) ②上游 1:1(vendored 源树、官方技能文案) ③运行时契约(CLI/HTTP,逐条实测) ④实测(无头冒烟)。**本节写成时未做**:实机 Electron/CDP 冒烟、打包与热同步(铁律 18)、提交——打包与实机隔离实测已在同日补做,见 §16.84;热同步与提交仍未做。
  - **升级流(pin ×2)**: `fetch-openfilm-shell.mjs` COMMIT→`bdc315a`(=上游 v0.5.5),`.pinned` 同;`fetch-openfilm-runtime.mjs` OPENFILM_VERSION→0.5.5。壳源树 `tintin-resources/openfilm-shell-src/{openfilm,chat,shared}` 与 `tintin-resources/src/*` 按上游 `packages/openfilm`、`apps/desktop/chat/src`、`packages/shared/src`、`apps/desktop/src` 整树换代;三方合并,TinTin 增量逐条重放,上游已自带同款能力的按上游(如标题栏让位)。
  - **运行时与进程模型(③④实测)**: `openfilm open` 起的是**监督进程**(`studio/server/main.mjs`,非 worker),Studio 是它的子 worker;`run.json = {pid, supervisor, origin, pagesOrigin, key}`;worker 异常退出 1 秒后被监督进程拉起;优雅停止=`POST /api/quit`(x-studio-key)。主进程调用的 Studio HTTP 面(新模块 `film-studio-api.ts`):鉴权头 `x-studio-key`(不带=401,实测)、`/api/projects?all=1`、`/api/projects/<id>/history/turns` 的 GET/POST `{agent?, session?, files}`、`<turn>/undo`、`/start`、`/end`;撤销未留存或已撤销的一轮=code `gone`。
  - **主进程拆分(铁律 4;main-hook.ts 929/1023 行)**: 新增 5 个 TinTin 专属模块并登记 `verify-desktop-variants.mjs` allowedTintinAdditions——`film-project-dir.ts`(项目内 Studio 文件夹)、`film-chat-ipc.ts`(13 个 `desktop:chat:*` 通道,字面量登记以便 handoff 审计提取)、`film-conversations.ts`(`desktop:conversations:list|list-many|edit|open`;分叉=1:1 官方 conversation-fork.mjs)、`film-studio-api.ts`、`film-studio-stop.ts`;各带 spec。
  - **`.film`→`.openfilm`**: 0.5 起官方 PROJECT_DIR=`.openfilm`,旧 `.film/` 在项目首次被遇见时并入(`project-folder.mjs` settleEarlierDir)。TinTin 侧跟随:聊天日志/引用图/轮次快照(`film-chat.ts`)、轮次变更(`film-turn-changes.ts`)、`openfilm:saveRefImage`(plugin.js)全部落在 `.openfilm/`;`film-project-dir.ts` 同款并入逻辑(服务端搬走 `.film/` 后本侧仍读得到存档);`PROJECT_SKIP` 两个目录都跳过。
  - **撤销改走 Studio 项目历史**: 0.5.5 一轮的留存/撤销交给 Studio 的 history turns(`o.turns.keep`),不再自持撤销盘;真实 IPC 链实测 settle→keep→undo 返回 `{ok:true, restored:2, kept:['notes.txt']}`,二次撤销=`gone`。
  - **退出清场修监督进程(④实测)**: 只杀 worker pid 时监督进程 1 秒内把它拉起(冒烟期间复现)→ `film-studio-stop.ts` `stopStudioSync()`:读 run.json,先 `taskkill /T /F` 监督进程再 worker,删 run.json;main-hook 退出时对 `<channelHome>/openfilm-studio` 调用。修后退出 2.5 秒无残留进程与端口监听。
  - **壳页 bridge.ts(上游 0.5.5 为底 914 行;TinTin 0.4 版 545 行 → 合并后 1016 行)**: ①**合并教训**——三方合并后 `projectId` 的定义被丢、3 处引用悬空(`follow()` ReferenceError),类型检查抓到后补回上游的地址读取(`/projects/<id>`;嵌入页在 `/open` 无此路由→`tintinFilmDir` 按路径匹配的影片目录跟随保留)。②`requestShowSkills()`=`show-examples{open:{kind:'skill'}}`,技能深链(onOpenLink 带 uid)同命令;上游把 Community 首行从 `'plugins'` 改为 `'featured'`,该桥 API 现落在「精选」页(2026-11-19 裁决后无可见入口,仅深链路径)。③标题栏让位改走上游 0.5.5 的 `titlebar` 信号(`src/titlebar.mjs`,已 vendor)。
  - **studio-preload(页面↔preload 契约)**: 94 条路径与上游 kinds 一致、0 处类型不符;补 0.5.5 新原生面(多选文件 pick-files、deleteSession、conversations 面);TinTin 自有成员保留(`tintinFilmDir`/saveRefImage 等);`tabs` 有意不提供(页面 31 处使用均有守卫)。
  - **壳构建接线**: ①`build.mjs` 给 vendored 包建 `plugins` junction(工作台插件的页面源码;`tintin-resources/.gitignore` 登记 `/plugins/`);②`vite.config.ts` 三处——`workbenchImportMap()`(页面 import map)、`openfilmAliases()`(0.5.5 起 `openfilm/<子路径>` 按 vendor 包 exports 解析)、`pluginDeps()`(插件页的同名依赖按本工作区解析);③取回脚本在运行时重装后清掉旧的 `dist.stock`(否则壳构建留存的「原厂 dist」是旧版)。构建=6158 模块,import map 13/13。
  - **main.tsx**: 1:1 上游——`host.canvasWriting`(画布写作模型选择器,取自聊天 ModelPopover)、挂 `<SignInDialog />`、仅主窗口挂聊天(`ownWindow` 守卫)。
  - **壳依赖**: `openfilm-shell/package.json` 按上游 packages/openfilm 声明对齐(@blocknote 0.57.0、@mantine 9.7.5、marked 17 系、katex、dompurify、fflate、gemoji、hls.js 1.7.4、mammoth 1.13.0、mermaid 12.4.1、shiki 4.6.0;playwright-core 1.64.1),根 package.json 补 resolutions 钉版;yarn.lock +113 包,`yarn install --immutable` 过。
  - **TinTin provider(2026-11-09 裁决)在 0.5.5**: ①`providers/index.mjs` 结构变了(无 keenable/BUILT_IN;服务=插件带入 SHIPPED+内核 KERNEL(openfilm, local)组成 BASE,freshProviders 每次按 BASE 重建)→取回脚本 2c 的挂载点=import 行+BASE 数组两处,**锚点对不上即报错退出**(旧写法「对不上就不改」会让 TinTin 服务悄悄消失而脚本照样 OK)。②契约 diff:Verb 增 `sts`;RunContext `key` 改可选并增 `door`;Provider 新增项全可选;`call()` 签名不变(内部改走 `sender(ctx)`);tintin.mjs 导入的 20 个助手名全在、19 个声明未变。`providers.json` 位置与 `custom[]`/`use` 形状不变。③**实测**(真实 0.5.5 Studio+桩服务端):`GET /api/providers` 列出 `tintin`(无密钥),`use` 的 tts/music/sfx/asr/cutout/image/image-search/video-search/video/web-search 指向它;真实 CLI `openfilm media get` 的 voice、tts、asr、music、sfx、cutout、image(MCP create_image→轮询→下载)、image-search、video-search、web-search、video(`--yes`)、call 全部触达服务端,文件落 `assets/`。④**测试方法教训**:桩与被测 CLI 不得同处一个会同步等待的进程——首轮用 `execFileSync` 卡住桩的事件循环,Studio→桩的请求无人应答,表现为「挂起 90 秒且未触达服务端」的假象。
  - **CLI 改名与 TinTin 文案跟改(③实测)**: 0.5.5 起顶层 `openfilm look|render|get` 退役(`no command`,exit 2):`openfilm film look [t|a-b]`、`openfilm film render [a-b] --out <file> --fps <n>`(位置参数=片段区间)、`openfilm media get <what>`(`--json`=整个输入;POST 体走 `--body <项目内文件>`;`tts` 必须 `--out`;无 Studio 页面在场时 `video` 须 `--yes`);`film look` 单帧=JPG、多帧=PNG,落 `.openfilm/cache/look/`。跟改=TinTin 自带技能 `resources/skills/openfilm/SKILL.md`(源+打包拷贝,prepare-skills 同步):命令全改名、`.film`→`.openfilm`、兜底通道 `call` 改写为实测可用的两种写法(GET 查询串进 `--path`;POST 先把 JSON 写进影片目录再 `--body` 指它——旧写法 `--json '<body>'` 在 0.5.5 报 `call has no --query`)、`look` 输出说明、`speed` 范围按官方技能更正(0.1–100,含页面);另=`film_tools` 的 film_render 描述、client-ui 工作规则 4、冻结技能种子 10 个文件 11 处(`npx openfilm get`→`media get`、`look`→`film look`;SOURCE 记 TinTin 补丁,钉定提交不变)。
  - **回归修复(④)**: ①`openfilm:renderProject`(文案智剪「直接出视频」)与 `film_render` 工具此前 spawn 已退役的 `openfilm render`→统一走 `studio-runtime.js` `renderArgs()`(`film render --out --fps`),单测+真实渲染(2 秒 320×180 带声 mp4,20.4 秒)。②既有小修:`flattenSessionConfigOptions` 的类型与 `null` 入参、BrandLogo/TinTinAppIcon 未用导入、roster 测试断言、bridge-surface 自测夹具(2026-10-21 起漂移)。
  - **锚表 141→213(铁律 13)**: 新落点 72 条(主进程 5 模块/preload/桥/构建接线/会话树/技能与文案/provider/种子),零删除。
  - **验证(2026-12-12)**: 壳构建 6158 模块、import map 13/13、构建页内 TinTin 定制串 661/684(未命中=10 条多行 i18n 文案的转义形态差异+13 条 browser-policy.mjs 主进程策略,本就不进页面);类型检查 Studio UI 0/聊天 0/壳层合并文件 0(`tintin-products.ts`、`tintin-library.ts` 12 条既有类型错,未触碰);上游 Studio UI 测试 70 文件 290 用例全过(1 个系统语言依赖);bundle 258 过;插件构建/typecheck 过,插件全量=11 文件/21 用例失败(与改动前同一批既有项:版本字面量 0.2.2-rc.1、图标帧、工作流 YAML、脚本串、pnpm/市场集成、mac 打包、沙箱 ACL、`D:\Project\scripts\bridge-surface.json` 硬路径);check:desktop-variants / check:bridge-surface / check:lint(0 错)过;无头冒烟(真实 0.5.5 运行时)=启动器/适配器/真实聊天 IPC 留存+撤销/页面首绘 229ms 0 异常/退出无残留。
  - **既有状况(非本次引入,待裁决)**: ①取回脚本工作区模式从 `<仓库>/node_modules/openfilm/skills` 取种子,而 npm 包自 0.3 起不带该目录(上游 2026-11-07 把 skills/ 移出包)→开发工位恒「跳过补拷」(技能列表为空),仅打包模式用包内种子;本工位已手工补拷。②种子 screen-demo 技能仍写 `npx openfilm capture`(上游 2026-10-18 起已无此命令),属上游文本自身过时;是否把种子重同步到 openfilm/skills 仓库当前版本另议。
  - **未挂载的 0.5.5 可选面(与 0.4.0 时同)**: 浏览器工作台、多窗口编辑器、`connectors.add`、深链、`agents.*` 管理 16 项;会话标题菜单随上游移入 Studio 顶栏。

- **§16.84 打包实测与三处阻断修复（2026-12-12 用户指令「自己打包测试」）**: 出包四次并在隔离实例里实机验证,过程中抓到「升级后视频剪辑打不开」的阻断缺陷并修掉。证据类=④实测(四次打包、下文各项实机隔离实测、源码实读 playwright-core 1.64.1 的 install/锁/下载代码)+①既有先例(主源失败回退 npmmirror、`taskkill /T /F` 整树、取 node.exe 的 300s 限时)。**未做**:热同步(铁律 18)、提交、NSIS Setup(只出 win-unpacked)、macOS 实机(整树停的进程组分支只有单测覆盖不到的平台逻辑)。
  - **打包**: Release Builder 模式 3 `node build.js --unpack --keep=N`,四次——0847(未修复)/ 0926(第一轮修)/ 0951(第二轮修)带 `--skip-tests`(原因见下一条);**1034(终包,不跳测试,完整门禁一次通过,6.5 分钟,5/7 产物校验全 ✔)**;归档 `releases\0.2.2-rc.1-20261212-1034-dir`(0951 已删,不占打包器的归档名额),用户原有 5 份归档未动。完整门禁实测:check:tintin 229 锚(104 份文档、15 条基线)/ 变体门禁 / 布局门禁(上游 `66491b05e3`)/ bundle 30 文件 265 用例 / media 46 文件 593 用例 / browser 16 文件 135 用例;手工另跑 check:handoff / check:bridge-surface / lint 0 错 / 插件 typecheck / 插件浏览器单测 19。包内容核对 28 项(运行时 0.5.5、TinTin provider 注册、壳页与定制串、技能与种子、主进程模块、下文四处修复均在包内、资源映射排除生效)。1034 与 0951 逐文件对比:50718 个文件大小与内容一致,不同处只有版本戳(`resources/app/package.json`、`TinTin.exe`)和一条 Node 编译缓存条目——下文在 0951 上的实测对终包同样成立。打包链(market:prepare、aa:prepare-release、取回脚本)未改动任何受控文件(根 package.json、yarn.lock 自升级改动后未再被改写,修改时间停在首次打包之前)。
  - **门禁更正(2026-12-12 10:28 用户不跳测试出包,布局门禁失败)**: `verify-layout` 报「检出的上游提交与 upstream.json 不一致」——子模块工作区停在上游 rc.5(`9c2670d`),而 `upstream.json` 与主仓库 gitlink 钉的是 rc.1(`66491b0`)。**不是在途提交**(本节上一版「子模块在途提交」的说法有误):reflog 显示 12-12 02:04 从 `sync/upstream-v2.0.24-next`(该分支把子模块钉到 rc.5)切回 master 时,子模块工作区留在了 rc.5。按 AGENTS.md 的设置步骤 `git submodule update --init --recursive` 对齐后布局门禁通过,完整门禁打包随之通过(终包 1034)。前三包虽跳了测试,包内 DSH 运行时本就是 rc.1(已装包 `0.2.2-rc.1×330`,与用户 12-10 归档同一构成;自有工作区取的是已安装的包,不读子模块),包内容没有因此偏离。
  - **实测 B(包 0847,未修复)= 阻断缺陷**: 模拟老用户升级(通道 home 里只有 0.4 的 1228 版浏览器)→ 点「视频剪辑」恒为「视频剪辑启动失败:Studio 启动超时（45s）」,已有用户升级后全部打不开。根因两层:①`film-browsers.ts` 只判「目录非空」,升级机器留着旧版即判已就位、不补;②0.5.5 运行时找不到无头壳会在 `openfilm open` 里自己下载(走主源),实测主源约 0.5MiB/s(118MB 的 10% 要 21 秒),45 秒的启动超时每次都把它掐断;镜像 npmmirror 9 秒下完。
  - **修 1——主进程补齐(`film-browsers.ts`)**: 对着运行时自带 playwright-core 的 `browsers.json` 校验版本,以目录里的 `INSTALLATION_COMPLETE` 为准;分两步——先补无头壳(0.5.5 运行时画页面只用它,源码实读 `src/browser.mjs`),主源限时 30s、到点换 npmmirror;再在后台补完整 chromium,先走上一步走通的那一档,主源限时 300s(node.exe 先例)。被时钟停掉的那一档在其余档都没成之后再得一次不限时(慢但下得完的网络不会永远补不上)。到点整树停(`taskkill /T /F`,同 `film-studio-stop.ts`)。实测对照(同一限速网络):全量补齐 357 秒(0926 包,后台一步让主源白爬 300 秒)→ 69 秒(0951 包)。
  - **修 2——点击路径(bundle `studio-runtime.js` 的 `ensureStudioBrowser`)**: 拉起 Studio 前先等无头壳就位,同时自己从镜像跑同一条安装(幂等;playwright 的注册表锁让两者排队),上限 150s;`openfilm:studio` 与 `openfilm:openProject` 都过这道门,没等到则回「影片浏览器尚未就位…」。运行时自己下载这条路不再被走到。界面(client-ui `syncProject`)等待超过 10 秒把提示换成「正在准备视频剪辑组件（升级或首装后首次需要下载，约 1 分钟）…」,调用一结束即撤,不盖失败提示。
  - **修 3——开机清场的次序(打包实测才暴露)**: `main-hook` 的开机清场按路径 `Stop-Process -Force` 结束**所有** `openfilm\bin\node.exe`,而补齐的安装子进程正是用它起的——同一次启动里排在前面,4 秒后被清场以 -1 结束(退出码 -1 是 Stop-Process 的特征;隔离实验证明单纯抢锁不会让持锁方死)。0926 包那次「22 秒打开」是这次误杀后镜像立刻接手的结果,不可依赖。改=补齐等清场收口(`staleRuntimeSwept`)再起,源码契约用例钉住。**附带发现(未改,待裁决)**:该清场不分实例——同时运行两份不同目录的 TinTin 时,后启动的一份会结束另一份的 Studio 与运行时进程。
  - **修 4——包里混进 282MB(打包实测才暴露)**: 包 0847 的 `resources/openfilm/playwright-browsers` 带 282MB 无头壳:开发机 staging 里实测时留下的残留(直接跑 dev 运行时、未带 `PLAYWRIGHT_BROWSERS_PATH`),被 `extraResources` 的 `tintin-resources/openfilm → openfilm` 整目录拷进包;打包器的回归检查只看 `resources/playwright-browsers`,用户此前 5 份归档均无此目录。改=删残留 + 该映射加 `filter`(三种写法用 electron-builder 自身的 FileMatcher 实测后取能连目录一起排除的那种),再放探针文件打包验证不入包;包体积 2.7G→2.4G。**建议**:打包器同一处检查补上 `resources/openfilm/playwright-browsers`。
  - **实机实测(包 0951,与终包 1034 逐文件一致;隔离实例=独立用户数据目录 + DSH_HOME + 端口,经 DevTools 协议操作)**: ①模拟升级、启动后马上点「视频剪辑」:提示 10 秒时转为「正在准备…」,**51 秒 Studio 页面出现**,69 秒浏览器全部补齐(日志:清场后 4 秒起补齐 → 主源 30 秒到点停 → 镜像 53 秒装好无头壳 → 69 秒完整);页面标题 TinTin、聊天根节点在、首 12 秒 0 报错。②同一份 home 再次启动:`browsers-present` 即刻、零下载,**4.3 秒**打开;配服务端地址(本地桩,不碰真实服务端)后 `/api/health` = openfilm-studio 0.5.5,`/api/providers` 的 `use` 十项(tts/music/sfx/asr/cutout/image/image-search/video-search/video/web-search)指向 `tintin`,页面有「选择产品:资料注入会话(@ 引用)」等定制入口,应用向服务端发出产品库/技能/模型/MCP 发现请求。③全新机器:下载中途退出 → 重启续补 67 秒到齐(chromium-1248、无头壳 1248、ffmpeg-1013、winldd-1007),点击 3.9 秒打开。④退出清场:Studio 运行中退出 1.5 秒、下载进行中退出 0.5 秒,包内进程与端口零残留、账本已删。⑤终包 1034 复测场景①:提示 10.4 秒时转为「正在准备…」,主源 30 秒到点停 → 镜像接力,**74 秒 Studio 页面出现**(当时同时在跑逐文件哈希对比、磁盘忙,比 ① 的 51 秒慢),77 秒无头壳就位、91 秒全部补齐;页面 1000×844 正常出画面(左侧 TinTin 智能体对话区、右侧「剪辑/画布」),首 12 秒 0 报错;正常退出 1.5 秒,进程、端口、台账零残留。
  - **本轮更正的事实(均有实测)**: ①Windows 上普通子进程随父进程结束(libuv 的 Job 句柄),`child.kill()` 不留孤儿;`detached` 子孙与 macOS/Linux 上会留——整树停对它们才是必需(单测里的假安装脚本因此用 detached 孙进程,反向验证过:只杀直接子进程则 4 条用例变红)。②`playwright install` 整个目录一把注册表锁:并发安装排队;持锁者被停后,等锁的一方要等锁陈旧(10 秒)再加自己的退避(等了 60 秒时一次要睡二十多秒)才接手——无头壳那步的限时不该长。③聊天底部标签在智能体就绪(配了服务端)时显示模型名、未就绪时显示「TinTin智能体」,该行与已提交的 0.4.0 版一字未改。
  - **留给用户定**: 无头壳主源限时 30s / 后台 300s / 点击路径上限 150s 三个常量;开机清场是否按实例区分;终包 1034 留不留——打包器把归档目录里所有 `-dir` 按修改时间从新到旧保留前 keep 份(默认 5),目录里现有 6 份(用户 5 份 + 1034),下次按默认值出包会清掉用户 12-06 2333、12-07 0010 两份最旧归档(平时只清一份);想全留请用 `--keep=7`,或用完后删掉 1034(回到用户原有的 5 份)。

- **§16.85 即梦 CLI 自动装配:官方源路径变更 + 失败可见可重试（2026-12-12 用户报障「登录即梦的按钮无法点击,也无法处理」）**: 证据类=③官方契约(当日读取官方安装脚本 `https://jimeng.jianying.com/cli` 的文本,未执行)+④实测(旧路径 404、新路径 200、`SKILL.md` MD5 与脚本一致;用户正式实例所在机器 `%USERPROFILE%\bin\dreamina.exe` 不存在)。**未做**:实机点开「登录即梦」走完设备码登录(用户正式实例正在运行,隔离实例的开机清场会结束它的视频剪辑进程)——随下一个包复测。
  - **根因(两层)**: ①官方脚本已把二进制与 `SKILL.md` 挪进 `dreamina_cli_beta/` 子目录(`DOWNLOAD_BASE=<根>/dreamina_cli_beta`;`version.json` 仍在上一级),`dsh-tintin-shared/lib/dreamina.js` 写死的旧路径对二进制与 `SKILL.md` 当日实测 404——首跑自愈装配必失败。②失败返回值在 `film-dreamina-channels.ts` 被丢弃、不记日志,`status.available=false`;卡片显示「未安装即梦 CLI(将自动从官方源装配)」,而「登录即梦」「安装技能」两个按钮的禁用条件都是 `!available`——死局。
  - **修 1——装配源对齐官方脚本**: `dreamina.js` 拆成根路径(只放 `version.json`)与 `dreamina_cli_beta/`(二进制 + `SKILL.md`)两个常量,落位不变(`<home>/bin/dreamina.exe`、`~/.dreamina_cli/`)。实测:Windows 二进制 200 / 31.6MB / MZ 头,`SKILL.md` 200 / 11442B / MD5=`2e56840d05784a92e70bded79239df85`(与脚本 `SKILL_MD5` 一致),`version.json` 200。契约用例钉住三条下载路径。
  - **修 2——失败可见、可重试**: 宿主保留装配结果;`status` 在 CLI 不可用时带回 `provisionError`,并以 `tintin-film-dreamina` 来源写应用日志(`provision` / `provision-failed`);`login-start` 在仍拿不到 CLI 时直接回「即梦 CLI 自动装配失败:<原因>」,不再去拉起不存在的 `dreamina`(旧:spawn ENOENT)。界面「登录即梦」不再因 CLI 缺失而禁用——点击即重新装配,成功进入登录,失败把原因显示在卡片上;「安装技能」依赖随 CLI 一起装配的官方 `SKILL.md`,CLI 缺失时仍禁用。装配入口留作注入点(单测用假装配,不碰官方源)。
  - **验证**: 共享包 28 用例(含新增的下载路径契约)、插件 `film-dreamina-channels.spec` 5 用例(含界面源码契约)、反向验证(两处修复各改回一处 → 对应用例变红,还原后逐字节一致)、插件 typecheck、壳层构建 6158 模块、Studio UI 类型检查 0、bundle 265 用例。
  - **附带发现(既有行为,未改,待裁决)**: ①工作区模式下 `fetch:openfilm` 会往 `tintin-resources/playwright-browsers` 装整套 719MB 浏览器(标准暂存内容),靠 `extraResources` 的排除规则不进包。②lite 链打完会把暂存运行时 `tintin-resources/openfilm` 整个剔除(`applyLitePackage`),打包器的 `restoreStaging` 只还原 bin 三件——双包之后单独构建壳层会报「OpenFilm 运行时缺失」,须先 `fetch:openfilm`(56 秒装回)。③升级后旧版浏览器目录留在用户通道 home 不清理:用户机器上 1228 版(约 690MB)与 1248 版并存,合计 1409MB。

- **§16.86 客户端撤除 TinTin 服务端配置;地址唯一配置点=视频剪辑「自定义服务」（2026-12-12 用户裁决「现在不是插件形式的吗,配置都是在每个插件里配置,整个客户端应该把这个配置去掉,还原以前的输入 deepseek api-key 之类的。每个插件找自己的插件配置的服务地址」）**: 背景=用户报障素材/服务端技能取不到,追因=客户端承载的 `server.url`(首启向导+设置卡写 tintin/config.json)还停在 12-03 的旧内网地址,而用户已在剪辑「自定义服务」配了新地址——同一服务端两处配置,客户端这份挡在主进程消费链前面(用户机器实测: providers.json=tintin.sophis.cn:8443(12:09 起)、store=192.168.111.31:8000(12-03 起),日志 skills-list `server:0`)。证据类=①用户裁决+④实测。**未做**:实机复测(用户实例在跑,不重启——素材出料/技能 server>0/首启不再弹欢迎向导,随下一包)。
  - **裁决落地**: ①撤「TinTin 服务器」设置卡(`settings.plugin.item` 注入,含地址输入/测试连接/三轴版本)与首启欢迎向导(`maybeShowSetupWizard`,「欢迎使用 TinTin/暂不配置/测试并配置」),client.js 1219→1052 行;②first-boot 播种退役(模块删除,main-hook 不再调);③客户端回归 stock——模型在 设置→模型 用 api-key 自配(2026-11-01 裁决的延续);④与裁决无关的「本地配置」卡(缓存目录/清理)保留;⑤`provisioned` 字段随 schema 保留只读(向导已撤,无写入方)。
  - **解析链(2026-12-12 版,`server-proxy.js`)**: ①视频剪辑「自定义服务」地址=新增第一源 `readStudioProvider`(实现在 `dsh-tintin-shared/lib/tintin-config-store.js` `readStudioTintinProviderUrl`:读 `<DSH_HOME>/openfilm-studio/providers.json` 的 custom[id=tintin].url,与 Studio 写盘同源;无文件/无条目/坏形态一律空串)→ ②config `server.url`(legacy,只读)→ ③tintin/config.json `server.url` → ④ai_config.json → 空串显式报错(2026-11-29 裁决不变)。bundle 主链(index.js 注入)与 main-hook `tinServerUrl`(素材库/服务端技能)同序。**兼容**:存量机器只要在剪辑里配好地址,providers.json 第一位压过旧值立即生效(每请求现读);从未在剪辑配置过的机器落回旧 store 值,不掉线。
  - **新桥**: `env:serverUrl` 通道(channel-table 处理器 + client 桥方法)——渲染层读「当前生效地址」的唯一入口,开机默认工作区 ensure 的门改用它(原来读 store,Studio-only 机器会漏建默认工作区)。
  - **验证**: shared 30 用例(新增 6:读取器取值/去斜杠/多条目取 tintin/六种空串形态)、bundle 266(新增撤除契约:无向导/无设置卡/`env:serverUrl` 桥在/main-hook 不再播种/first-boot 文件不存在/「本地配置」卡保留)、反向验证两处(解析链退回旧顺序→排序用例红;桥方法删除→契约用例红;还原逐字节一致)、插件 typecheck、行数门 client.js 1052/1209、index.js 1019/2000、main-hook 943/1023。

- **§16.87 上游同步落地:master = rc.5 + OpenFilm 0.5.5 一条线（2026-12-12 用户裁决「同步上游 + 更新视频剪辑本是一件事」;合并 `sync/upstream-v2.0.24-next`）**: 分支侧=12-11 晚的上游合并(桌面仓 213 提交,stable/beta/next 整代更新)+harness 钉 rc.5+TinTin 通道移植;master 侧=12-12 的 0.5.5 升级+四修复+即梦+地址归位(§16.83-16.86)。两线各缺对方的一半,本合并合成一条。证据类=①用户裁决+④实测(合并树出包 `releases\0.2.2-rc.5-20261212-1712-dir` 并实机验证)。**未做**:合入后 7 个分支自带打包/桌面集成测试区失败与 macOS 链,随后续批处理。
  - **冲突解法(9 文件)**: main-hook=master 的浏览器补齐/清场排序/地址归位装入分支的 rc.5 引导结构(channelHome 经 attachTinTinRuntime 交接,引导前问即抛);first-boot 按退役裁决删;变体门禁整取分支新模型(`tintin-channel.mjs` overlay 派生校验,Beta 派生+13 overlays)并登记 5 个新测试;两 package.json 取分支 rc.5 打包模型(`.desktop-build` payload + 新 asarUnpack)叠回 master 的 playwright-browsers 过滤器;root resolutions `@deepseek-ai/*` 整族随 rc.5、补回 0.5.5 钉版(blocknote/tiptap/prosemirror)与 dshmarket,open/pnpm 补丁随 rc.5 线退役;即梦图标测试断言按合并后壳源重写。
  - **合并后修的三处**: ①即梦注册急切调 `channelHome()` 在引导交接前抛出→应用空转无窗口(分支自带的未验证雷,`registerFilmDreaminaChannels` 改惰性 getter);②electronDist 44.7.0 走 GitHub 下载被阻断→npmmirror 镜像补;③打包器 5/7 校验还是旧模型(裸 app 目录+入口 tintin-main.js)→内嵌极简 asar 读取器(头布局按实测字节:JSON@16/L@12/基址 8+S)+入口双模型识别(`lib/tintin-main.js`|`lib/main.js`)。
  - **验证**: 变体(新模型)✓ 锚表 244✓ handoff✓ typecheck✓ bundle 272✓ 壳层构建✓ layout(上游 9c2670d3bc)✓;插件全量 7 失败均为分支自带区(Windows 路径分隔符/payload 清点等);**出包实测** `releases\0.2.2-rc.5-20261212-1712-dir`:实机点「视频剪辑」**4.3 秒打开**(浏览器已在位走快路径)、聊天根节点在、首 12 秒 0 报错、退出 1.5 秒零残留。
  - **合并后第四修——rc.5 侧栏适配(2026-12-12 用户报障「菜单挤在一行」)**: rc.5 前端把侧栏面板条目改成一排横向紧凑标签(BUTTON.panelRow 同排,原生三枚 ≈311px 已略超 280px 侧栏),TinTin 三行按旧竖排方式平塞进同一排 → 总宽 672px 被裁,媒体工具/视频剪辑/浏览器够不着。逐项实测:切换逻辑本身完好(TinTin 覆盖层随点击显隐、z9998 盖住主区),只是标签不可达。终版适配 = 纯 CSS:注入 `tintin-rc5-tab-wrap` 样式让 panelEntry 换行(flex-wrap + 行距),所有入口(原生+TinTin)换行后可见可点;**不用删除+重插的自校正**——该方案与 React 重渲染打成无限循环,渲染进程 94s CPU 打死(2051-dir 试验包实测,已废弃该包)。行查找同时健壮化:文字匹配在收起/图标态会落空(文字节点不在 DOM),补 aria-label 与「侧栏内首个 panelRow 按钮」两级兜底(findSidebarButton/firstSidebarPanelRow)。**已知遗留**: 注入行是 DOM 克隆,React 重渲染侧栏时会清掉它们(sidebarMo 随后重注,但存在可见性空窗)——治本 = 把 TinTin 视图注册进壳的原生面板机制(上游 ui-layout 的 MainPanelId/panelRow 体系,面板带固定/取消固定),属后续工作包。隔离注意: rc.5 框架不认 DSH_HOME 作隔离(数据目录走 DSH_DESKTOP_NEXT_HOME → ~/.dsh-tintin),隔离启动必须设后者,否则实例挂到真实数据目录(2026-12-12 曾发生,已修启动器并核点无损害)。
  - **合并后第五修——打包子命令统一 ELECTRON_MIRROR**: full 遍用显式 electronDist(node_modules/electron/dist),lite/nsis 遍没有、回退 GitHub 下载,阻断期 @electron/get 挂满 600s 超时(zip 到 100% 后校验请求仍挂,17:54 失败实测)。packaging-command.ts 的 spawn env 统一注入 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`(显式设置优先)。
  - **对账机制(2026-12-12 用户要求「升级后自己找要恢复哪些定制」)**: 12-11 会话已建两件工具,本轮起为升级合并的标准动作——`scripts/inventory.mjs`(对 1206 个 vendored 文件逐个标注 TinTin 改动/新增 vs 新上游,产出 inventory.json;本轮实测: TinTin 改 340/新增 491,**336 个 overlay 文件上游同时改了它们**)与 `dist-custom-marks.mjs`(把清单定制串逐条到构建产物页面查存活,12-11 口径 661/684)。**缺口**: 两件只覆盖视频剪辑壳,聊天侧(侧栏注入/会话框上下文条)未覆盖——本轮的侧栏丢行与会话框复活都是聊天侧,对账没照到;补齐聊天侧清单与「已废弃定制」段(复活即报红)为后续工作。
