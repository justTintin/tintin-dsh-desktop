// ====================================================================
// server-api.ts — 服务端接口类型桥接层（F-1 → F-2 迁移过渡层）
//
// ⚠️  单一真实来源（SSOT）= packages/tintin-media-bundle/src/types/api-contract.generated.ts
//     由 `npm run contract:gen`（活服务端）或 `npm run contract:gen-local`
//     （本仓 openapi-latest.json 快照）从服务端 OpenAPI 3.1.0 规范生成，
//     任何请求/响应字段名、类型不一致都以它为准。
//
// 2026-09-25 自源项目 TinTin_Client_Electron desktop/types/server-api.ts
// 一比一移植（唯一改动：SSOT 导入路径随本仓目录布局调整；快照取自源仓
// openapi-latest.json 原件）。
//
// 本文件三层结构：
//   1. SSOT 锚点  — paths / components 直接 re-export 自契约（权威）
//   2. Contract   — components.schemas 命名 schema 的别名区（权威）
//   3. Common     — 客户端本地业务约定类型（非契约 schema，保留在客户端）
//   4. API_PATHS  — 路径常量（方便 IPC / server-proxy.js 使用，字符串可对比契约）
//   5. Namespaces — 业务域过渡类型（与现有业务代码兼容，字段以契约为准）
//
// F-3 verify-contract.js 会在 CI 中对比本文件 vs 契约的路径/字段漂移。
// ====================================================================

import type {
  paths      as _paths,
  components as _components,
} from './api-contract.generated'

// ─────────────────────────────────────────────────────────────────────
// 0. SSOT 锚点（OpenAPI 契约单一真实来源）
//    业务代码精确引用请求/响应字段时，请用：
//      import type { paths, components } from '@/api/tintin-client'
//      type R = paths['/health/capabilities']['get']['responses'][200]['content']['application/json']
// ─────────────────────────────────────────────────────────────────────
export type paths      = _paths
export type components = _components

// ─────────────────────────────────────────────────────────────────────
// 0b. Contract — 契约命名 schema 锚点区（权威 = 100% 对齐 components.schemas）
//     每次 contract:gen 后若命名 schema 变化，这里会直接报错。
//     命名规则：components.schemas 里的 key 名原样映射为 PascalCase。
// ─────────────────────────────────────────────────────────────────────
export namespace Contract {
  export type Body_ocr_image_material_ocr_post    = _components['schemas']['Body_ocr_image_material_ocr_post']
  export type Body_remove_subtitle_vsr_remove_post = _components['schemas']['Body_remove_subtitle_vsr_remove_post']
  export type Body_split_video_montage_split_post = _components['schemas']['Body_split_video_montage_split_post']
  export type Body_transcribe_whisper_transcribe_post = _components['schemas']['Body_transcribe_whisper_transcribe_post']
  export type OCRLine        = _components['schemas']['OCRLine']
  export type OCRResponse    = _components['schemas']['OCRResponse']
  export type HTTPValidationError = _components['schemas']['HTTPValidationError']
}

// ─────────────────────────────────────────────────────────────────────
// 1. Common — 全局通用类型
//    [注意] 以下类型是客户端-服务端业务约定，未在契约 components.schemas 声明：
//    · TaskIdPrefix / TaskStatus / UnifiedTaskType — 枚举字符串联合
//    · PaginatedResponse<T>                        — 通用分页包装器
//    · ArtifactItem / CapabilityRegistryItem       — 服务端返回为 inline object
//    · CapabilitySwitch                            — GET /health/capabilities 每项子结构
//    校验方式：F-3 verify-contract.js 抽样等价 paths 响应结构匹配。
// ─────────────────────────────────────────────────────────────────────

/** 任务 ID 前缀约定（V2 分工文档 §2 + V3 §2.2）：客户端不新增前缀 */
export type TaskIdPrefix =
  | 'c_'   // 渲染 / 成片任务 / 媒体工具（V3 S1/S2 rembg、vsr 必须复用此前缀）
  | 'a_'   // 智能体编排子任务（父子任务树）
  | 't_'   // 转码 / 后台派生任务

export type TaskStatus =
  | 'queued'             // 排队中
  | 'processing'         // 执行中（含 children_progress）
  | 'waiting_user_input' // 人工确认挂起（PATCH confirm/cancel/resume）
  | 'paused'             // 暂停
  | 'completed'          // 完成
  | 'failed'             // 失败（保留 7 天可 retry）
  | 'cancelled'          // 已取消

/** 成片任务类型枚举（/tasks/unified 过滤） */
export type UnifiedTaskType =
  | 'editor_render'
  | 'digital_human'
  | 'rembg_matting'  // V3 S1
  | 'vsr_enhance'    // V3 S2
  | 'storyboard_export'
  | 'storyboard_generate' // 仿视频 V3.5 素材准备（scheduled 成片队列，PRD-M-5 §5.1）
  | 'script_generate'
  | 'tts_generate'
  | 'asr_transcribe'

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  page_size: number
  has_more: boolean
}

export interface ArtifactItem {
  artifact_id: string
  task_id: string
  name: string
  kind: 'image' | 'video' | 'audio' | 'text' | 'zip' | 'other'
  url?: string            // 本地绝对路径或服务端 GET URL
  size_bytes?: number
  mime_type?: string
  created_at: string
  metadata?: Record<string, any>
}

/** 能力注册表条目（V2 §13 Orchestrator 完整 schema / S1 GET /agent/registry） */
export interface CapabilityRegistryItem {
  key: string                          // 唯一能力 key（eg "llm.chat", "material.stock_search"）
  name: string                         // 人类可读中文名
  description?: string
  category:
    | 'llm' | 'asr' | 'tts' | 'vision'
    | 'material' | 'montage' | 'editor'
    | 'digital_human' | 'agent' | 'system'
  executor: 'server' | 'client_tool' | 'external'  // 执行位置
  endpoint?: string                    // executor=server 时必填，HTTP 路径
  input_schema?: Record<string, any>   // JSON Schema
  output_schema?: Record<string, any>
  requires_approval?: boolean          // 人工确认前置
  poll?: { endpoint: string; interval_sec: number }  // 异步任务轮询地址
  enabled?: boolean
}

/** 能力开关（S4 GET /health/capabilities -> capabilities 下每项的结构） */
export interface CapabilitySwitch {
  enabled: boolean
  models?: string[]        // rembg / llm 等
  modes?: string[]         // vsr: repair/superres/both
  engines?: string[]       // stock_search: pexels/pixabay/...
  url?: string             // 子服务地址（whisper/voice_clone）
  [extra: string]: any
}

// ─────────────────────────────────────────────────────────────────────
// 2. API_PATHS — 路径常量（服务端 URL 名空间，避免字符串散落在业务层）
//
// 【验证】F-3 verify-contract.js 会把本对象所有叶子字符串（string 类型、非函数）
//        与 OpenAPI 契约 paths interface 的 key 做集合对比，
//        任何缺失 / 多余路径都会在 verify 阶段 FAIL，阻断提交。
//        函数形式的路径（如 scriptsItem: id => `/api/storyboard/scripts/${id}`）
//        在 verify 中按 "去掉参数段的前缀" 做抽样匹配。
// ─────────────────────────────────────────────────────────────────────

export const API_PATHS = {
  health: {
    capabilities: '/health/capabilities',
    check:        '/health/check',
  },
  stats: {
    workbench: '/stats/workbench',
  },
  llm: {
    chatCompletions: '/llm/chat/completions',
    adjustCopywriting: '/script/adjust-copywriting',
    list:  '/script/list',
  },
  asr: {
    transcribe: '/whisper/transcribe',
  },
  workflow: {
    run: '/workflow/run',
  },
  material: {
    list:        '/material/list',
    search:      '/material/search',
    serve:       '/material/serve',
    thumbnail:   '/material/thumbnail',
    ocr:         '/material/ocr',
    stockSearch: '/material/stock_search',
    scoreClip:   '/material/score-clip',
    // 镜头级检索/切片（素材管理与镜头匹配设计 §8；服务端 openapi 实测已挂载，
    // 与 server-proxy.js API_ENDPOINTS.material 成对维护，勿在此之外硬编码路径）
    searchShots:      '/material/search/shots',
    searchShotsBatch: '/material/search/shots/batch',
    slice:            '/material/slice',
    sliceTask:        '/material/slice/task',
    shotsStatus:      '/material/shots/status',
    indexShots:       '/material/index/shots',
    shotThumb:        (id: string | number) => `/material/shot_thumb/${encodeURIComponent(String(id))}`,
  },
  montage: {
    split:    '/montage/split',
    concat:   '/montage/concat',
    bgm:      '/montage/bgm',
    auto:     '/montage/auto-mix',
  },
  audio: {
    genBgm:  '/audio/gen/bgm',    // AI 生成 BGM（MusicGen-small，原客户端 gen_bgm 同口径）
  },
  prompt: {
    video:    '/prompt/video',
  },
  vsr: {
    enhance: '/vsr/enhance',      // V3 S2
    remove:  '/vsr/remove',
  },
  generate: {
    // 视频素材生成（comfygen；2026-11-25 文案混剪按镜头 AI生成）
    video: '/generate/video',
  },
  viral: {
    // 仿爆款（Viral Clone）后端端点；请求/响应字段以原客户端 viral_clone_client.py 实际调用为准
    analyze:  '/viral/clone/analyze',   // 拆解爆款（同步）
    plan:     '/viral/clone/plan',      // 复刻规划（同步，依赖 analyze）
    flow:     '/viral/clone/flow',      // 全链一条调用（拆解 + 复刻规划）
    generate: '/viral/clone/generate',  // 三替换素材生成 v1（服务端 E-3.0 就绪后开放）
    montage:  '/viral/clone/montage',   // 复刻成片组装 v1
    review:   '/viral/clone/review',    // 复刻 vs 爆款对比报告
    pipeline: '/viral/clone/pipeline',  // 替换管道串联（后台任务 + poll）
  },
  rembg: {
    // 2026-09-07 契约对齐：服务端实装 POST /matting（file+model，同步回 PNG 二进制）+ GET /matting/models；
    // 旧 /rembg/matting 异步任务模式从未实装（openapi 无此路径）
    matting: '/matting',
    models:  '/matting/models',
  },
  vision: {
    reversePrompt: '/vision/reverse-prompt',  // V3 S3
  },
  digitalHuman: {
    generate:   '/digital-human/generate',
    listModels: '/digital-human/models',
  },
  comfygen: {
    // 仿视频 V3.5 §11-19（2026-10-02）：枚举唯一源——gen_spec 快照（非代理，
    // comfygen 离线可用），含 scene 四要素/cameras/fidelity 中文标签与 ratio→尺寸换算
    enums: '/comfygen/enums',
  },
  copywriting: {
    // 文案生成（VoiceoverIn：product_desc 必填/duration_s/hint/formula/platform/skill_id）
    // ——文案混剪 Step1 十稿全量+仿视频第 2 步「重新生成文案」共用；formula 缺省=每次
    // 返回约 10 种文案写法（2026-10-03 用户裁决），platforms=平台字典（下拉数据源）
    voiceover: '/copywriting/voiceover',
    platforms: '/copywriting/platforms',
  },
  // TTS 统一入口（/indextts/tts，IndexTTSRequest：text 必填，engine/sample_id 可选——
  // 客户端默认 voxcpm=2026-09-28 用户裁决，整段直发不拆句）：仿视频口播配音
  tts: '/indextts/tts',
  voice: {
    // 声音样本库（GET /voice/samples，audio_url 字段——与声音克隆页/文案混剪 Step3 同源；
    // 仿视频配音的参考声音下拉）
    samples: '/voice/samples',
  },
  storyboard: {
    scriptsList: '/api/storyboard/scripts',
    scriptsItem: (id: string) => `/api/storyboard/scripts/${id}`,
    // 分镜专用生成链（2026-12-04 实测接入：异步任务 {task_id,poll}；双语结构化提示词
    // prompt_zh/en + prompt_struct 仅此链产出——文案智剪「AI 生成分镜」主链切此，失败回退 LLM 代理链）
    generate:      '/api/storyboard/generate',
    // 九宫分镜粗稿整体确认（v4.3 闸门①：draft_status→confirmed，解锁 stage=frames 精稿）
    draftConfirm: (id: string) => `/api/storyboard/scripts/${id}/draft/confirm`,
    // 仿写文案分配到逐镜旁白（2026-10-04：text 缺省=主稿，服务端按镜切分写 shot.audio）
    distributeVoiceover: (id: string) => `/api/storyboard/scripts/${id}/distribute-voiceover`,
    // 仿写文案重写画面/旁白/场景（2026-10-04 上线：text 缺省=主稿；LLM 按新文案重出 visual/scene/audio）
    rewriteVisuals: (id: string) => `/api/storyboard/scripts/${id}/rewrite-visuals`,
    sixView: (id: string) => `/api/storyboard/scripts/${id}/six-view`,
    sixViewResult: (taskId: string) => `/api/storyboard/scripts/six-view/result/${taskId}`,
    sixViewDelete: (id: string, view: string) => `/api/storyboard/scripts/${id}/six-view/${view}`,
    save:        '/api/storyboard/scripts',
    // 仿视频 V3.5（PRD-M-5，2026-10-02 v1.0+评审复核 §9 新增最小集）：
    // 实测（2026-10-02 openapi 探针）：imitate 挂在 scripts 集合下
    imitate:     '/api/storyboard/scripts/imitate',
    // 本地视频预上传（multipart file → 入素材库 → material://{id} 作 imitate.video）
    imitateUpload: '/api/storyboard/scripts/imitate/upload',
    // HumanGate② 数据面（实测 multipart：first/last 文件 + confirmed 布尔）
    shotFrames:  (id: string, name: string) => `/api/storyboard/scripts/${id}/shots/${encodeURIComponent(name)}/frames`,
    // 九宫图总览 PNG（v4.7 契约 2026-10-05：服务端 worker 落 FRAMES_ROOT/{sid}/storyboard.png
    // + 回填 meta.storyboard_grid={path,source}；客户端 GET 本端点直取展示）
    storyboardGrid: (id: string) => `/api/storyboard/scripts/${id}/storyboard-grid`,
    // Seedance 交付包（v4.9 收口 2026-10-05：九宫格图一张+逐镜 prompt_zh/camera_zh/
    // seed_base/duration/粗稿帧 URL 一次取全——九宫格图+提示词=Seedance 生成视频交付物）
    storyboardPack: (id: string) => `/api/storyboard/scripts/${id}/storyboard-pack`,
  },
  agent: {
    registry:              '/agent/registry',
    tasks:                 '/agent/tasks',
    tasksItem:             (id: string) => `/agent/tasks/${id}`,
    tasksItemConfirm:      (id: string) => `/agent/tasks/${id}/confirm`,
    tasksItemPause:        (id: string) => `/agent/tasks/${id}/pause`,
    tasksItemResume:       (id: string) => `/agent/tasks/${id}/resume`,
    tasksItemRetry:        (id: string) => `/agent/tasks/${id}/retry`,
    tasksItemCancel:       (id: string) => `/agent/tasks/${id}/cancel`,
    artifacts:             '/agent/artifacts',
    tasksArtifacts:        (id: string) => `/agent/tasks/${id}/artifacts`,
    chat:                  '/agent/chat',
    sessionsList:          '/agent/sessions',
    sessionsItem:          (id: string) => `/agent/sessions/${id}`,
  },
  tasks: {
    unifiedList:            '/tasks/unified',
    unifiedItem:            (id: string) => `/tasks/unified/${id}`,
    item:                   (id: string) => `/tasks/${id}`,
    itemResult:             (id: string) => `/tasks/${id}/result`,
  },
  scheduled: {
    tasksList: '/scheduled/tasks',
    tasksItem: (id: string) => `/scheduled/tasks/${id}`,
  },
  // MG 动画（Remotion 服务端渲染，2026-12-04 实测契约）：模板目录/单帧预览/异步渲染任务
  mg: {
    templates: (id?: string) => id ? `/mg/templates/${id}` : '/mg/templates',
    preview:   '/mg/preview',
    generate:  '/mg/generate',
    status:    (taskId: string) => `/mg/status/${taskId}`,
    result:    (taskId: string) => `/mg/result/${taskId}`,
  },
  editor: {
    renderPackage: (id: string) => `/editor/render/${id}/package`,
  },
  system: {
    license: '/system/license',
    licenseMachineId: '/system/license/machine-id',
    guide:   '/guide',
  },
} as const

export type ApiPathLeaf =
  | string
  | ((...args: any[]) => string)

// ─────────────────────────────────────────────────────────────────────
// 3. Namespaces — 业务域过渡类型
//
// ⚠️  过渡说明：
//    本区块类型为"客户端字段快照"，用于与现有业务代码调用（stores/server.ts、
//    stores/tasks.ts、8 个媒体工具组件）保持编译兼容。
//    字段命名与服务端 OpenAPI 契约不一致的点如下（verify-contract 会报告）：
//
//    | 过渡类型                    | 契约权威等价                              | 差异说明
//    +-----------------------------+-------------------------------------------+------------------------------
//    | MaterialAPI.OcrRequest      | Contract.Body_ocr_image_material_ocr_post | 请求字段：image: Blob ↔ file: string
//    | MaterialAPI.OCRResponse     | Contract.OCRResponse                      | 响应字段：过渡版缺 filename/total，多 boxes
//    | ASRAPI.TranscribeRequest    | Contract.Body_transcribe_whisper_..._post | 请求字段：audio ↔ file
//    | VSRAPI.RemoveRequest        | Contract.Body_remove_subtitle_vsr_remove  | 2026-08-28 M4 已对齐（video 路径 ↔ file multipart）
//    | Rembg/VSR/Workflow…Request  | 契约 paths[X].post.requestBody            | 本文件声明为 Blob，契约用 multipart File
//
//    新业务代码请使用 paths[path].method.parameters / responses 精确引用，
//    不要直接依赖过渡类型；verify-contract 每次 contract:gen 后会重跑差异扫描。
// ─────────────────────────────────────────────────────────────────────

export namespace HealthAPI {
  export interface CapabilitiesResponse {
    server_time: string
    capabilities: {
      rembg:          CapabilitySwitch
      vsr:            CapabilitySwitch
      vsr_remove:     CapabilitySwitch
      whisper:        CapabilitySwitch
      voice_clone:    CapabilitySwitch
      stock_search:   CapabilitySwitch
      reverse_prompt: CapabilitySwitch
      llm:            CapabilitySwitch
      asr:            CapabilitySwitch
      digital_human:  CapabilitySwitch
      montage:        CapabilitySwitch
      ocr:            CapabilitySwitch
    }
    queue_load: Record<string, number>  // key = 能力名，value = 排队任务数
  }
}

export namespace StatsAPI {
  export interface WorkbenchResponse {
    recentTasks:  number
    runningTasks: number
    scripts:      number
    materials:    number
  }
}

export namespace LLMAPI {
  export interface ChatMessage {
    role: 'system' | 'user' | 'assistant' | 'tool'
    content: string
  }
  /**
   * OpenAI 风格多模态 content 分段（视觉模型带图输入）。
   * 对照原客户端 studio/gui/hook_score_page.py L211-216 与
   * marketing_detect_page.py L124-128：
   *   content = [{"type":"text","text":...}, {"type":"image_url",
   *              "image_url":{"url":"data:image/jpeg;base64,..."}}]
   * 主进程 llm:chat 原样透传 messages（server-proxy.js），服务端选视觉模型。
   */
  export interface ChatContentPart {
    type: 'text' | 'image_url'
    text?: string
    image_url?: { url: string }
  }
  /**
   * 请求侧 message：content 允许 string（纯文本）或分段数组（多模态）。
   * ChatMessage 结构上可赋值给它，故既有纯文本调用点无需改动；
   * 响应侧仍用 ChatMessage（content: string），避免破坏既有消费方。
   */
  export interface ChatRequestMessage {
    role: 'system' | 'user' | 'assistant' | 'tool'
    content: string | ChatContentPart[]
  }
  export interface ChatCompletionsRequest {
    /** API-GUIDE 契约默认 ""（服务端使用其默认模型），客户端允许不传 */
    model?: string
    messages: ChatRequestMessage[]
    temperature?: number
    stream?: boolean
  }
  export type ChatCompletionsResponse = {
    id: string
    model: string
    choices: Array<{
      index: number
      message: ChatMessage
      finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter'
    }>
    usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
  }
  /** GET /llm/models 条目（实测契约：{id,name,provider,provider_name,max_tokens,type}） */
  export interface LlmModel {
    id: string
    name: string
    provider: string
    provider_name?: string
    max_tokens?: number
    type?: string
  }
  /** GET /llm/models 响应 */
  export interface LlmModelsResponse {
    models: LlmModel[]
    providers?: Array<{ name: string; enabled: boolean; model_count: number }>
  }
  /** GET /llm/providers 条目（api_key 服务端脱敏回显，如 sk-***48b） */
  export interface LlmProvider {
    name: string
    base_url?: string
    api_key?: string
    enabled?: boolean
    template?: string
    models?: Array<{ id: string; name: string; max_tokens?: number; type?: string }>
  }
  /** GET /llm/providers 响应 */
  export interface LlmProvidersResponse {
    providers: Record<string, LlmProvider>
  }
}

export namespace CopywritingAPI {
  /** POST /copywriting/voiceover（2026-10-03 契约，源码实读）：服务端自持 prompt；
   *  formula 缺省=十稿全量（每写法一稿，客户端挑选确认），锁定=单稿；字典 GET /copywriting/formulas */
  export interface VoiceoverRequest {
    /** 产品描述（必填，缺失 400） */
    product_desc: string
    /** 目标时长（秒），(0,600]，缺省 30 */
    duration_s?: number
    /** 补充要求（可选） */
    hint?: string
    /** 创作方法技能 id（GET /skills，可选） */
    skill_id?: string
    /** 目标平台（缺省抖音；GET /copywriting/platforms 查字典，未知 400） */
    platform?: string
    /** 文案写法（缺省空=十稿全量；锁定=单稿） */
    formula?: string
  }
  /** 十稿全量响应：单稿失败该稿带 error 不拖垮整体，全部失败 502 */
  export interface VoiceoverVariantsResponse {
    variants: Array<{
      formula: string
      text?: string
      chars?: number
      duration_s?: number
      budget?: number
      retried?: boolean
      error?: string
    }>
    platform?: string
    skill_id?: string
  }
  /** 单稿响应（2026-09-13 旧版契约；新版 formula 锁定同形） */
  export interface VoiceoverSingleResponse {
    text: string
    chars: number
    duration_s?: number
    budget: number
    retried: boolean
    formula?: string
    platform?: string
    skill_id?: string
  }
  /** 双形态 union：归一消费走 copywritingMontageStep2ConcatLogic.voiceoverCandidatesFromResponse */
  export type VoiceoverResponse = VoiceoverVariantsResponse | VoiceoverSingleResponse
}

export namespace ASRAPI {
  export interface TranscribeRequest {
    audio:       Blob   // multipart/form-data；客户端上传字段名 = "audio"
    language?:   string
    task?:       'transcribe' | 'translate'
    word_timestamps?: boolean
    fmt?:        'srt' | 'json' | 'txt'  // 2026-09-07：json 返回 {segments:[{words 字级时间戳}]}，供光标定位帧
  }
  export interface TranscribeResponse {
    task_id?:    string
    text:        string
    segments?:   Array<{ start: number; end: number; text: string; words?: Array<{ word: string; start: number; end: number }> }>
    language?:   string
    duration_s?: number
  }
}

export namespace TTSAPI {
  // 契约（2026-09-05 服务端 openapi.json 实测；同日用户裁决：声音克隆固定 IndexTTS，
  // voxcpm 调用已删除，本类型即 IndexTTSRequest 口径）：
  //   POST /indextts/tts → text + sample_id/prompt_audio/lang/duration_factor/
  //   emo_text/emo_alpha/resp（无 engine 字段）；内部任务队列异步执行，HTTP 等完成后响应：
  //   默认 WAV 二进制（+X-Audio-Url 头），resp=json 返 {audio_url, task_id, ...}
  export interface GenerateRequest {
    text:        string
    sample_id?:  number            // 推荐：/voice/samples 样本库 id
    prompt_audio?: string          // 旧方式：base64 内联音频（保留兼容）
    lang?:            string       // 默认服务端 'ZH'
    duration_factor?: number       // 语速因子，默认 1
    emo_text?:        string       // 情感描述
    emo_alpha?:       number       // 情感强度，默认 0.6
    resp?:            'json' | ''  // 'json' 返 {audio_url, task_id}
  }
  export interface GenerateResponse {
    // WAV 二进制响应（主进程转 base64 透传）
    audio_base64?: string
    content_type?: string
    // JSON 响应（兼容未来服务端切换）
    task_id?:    string
    audio_url?:  string
  }
  // API-GUIDE 契约（POST /voice/samples）：multipart 上传音频样本
  export interface UploadSampleRequest {
    file:  Blob                  // 音频文件（wav/mp3）
    name:  string                // 样本名称
    text?: string                // 对应文字（可选）
  }
  export interface UploadSampleResponse {
    id:         number
    name:       string
    filename:   string
    size:       number
    audio_url:  string
    created_at: string
  }
  export interface VoiceSample {
    id:         number
    name:       string
    duration_s: number
    audio_url:  string
    speaker?:   string
    created_at?: string
  }
  export type VoicesSamplesResponse = VoiceSample[]
}

// WorkflowAPI（CoverMaker 一键成片编排）已随媒体包封面卡退役删除（2026-11-09 用户裁决）：
// 唯一消费方 CoverMaker.vue 移除，服务端 /workflow/run 端点不在本包契约面。

export namespace MaterialAPI {
  export type MediaKind = 'image' | 'video' | 'audio' | 'all'
  export interface ListRequest {
    type?:          MediaKind
    brand?:         string
    model?:         string
    category?:      string
    tags?:          string[]
    min_resolution_w?: number
    duration_range_sec?: [number, number]
    page?:          number
    page_size?:     number
    query?:         string
  }
  export interface MaterialItem {
    id:              string
    path:            string            // 本地绝对路径 或 URL
    thumb:           string
    media_type:      'image' | 'video' | 'audio'
    width?:          number
    height?:         number
    duration?:       number
    brand?:          string
    model?:          string
    tags?:           string[]
    author?:         string
    source?:         string            // stock 引擎 eg pexels
    created_at?:     string
  }
  export type ListResponse = PaginatedResponse<MaterialItem>

  export interface StockSearchRequest {
    query:       string
    kind:        MediaKind
    page?:       number
    page_size?:  number
    engines?:    string[]
    license_required?: boolean
  }
  export type StockSearchResponse = PaginatedResponse<MaterialItem>

  export interface OcrRequest {
    image: Blob
    lang?: 'zh' | 'en' | 'zh+en'
  }
  export interface OcrResponse {
    text: string
    boxes?: Array<{ x0: number; y0: number; x1: number; y1: number; text: string; confidence: number }>
  }

  // ── 镜头级检索/切片（设计 §8）：服务端 resp200 未强类型、且无法从当前环境
  //    contract:gen 刷新 → 按实测响应在客户端手写类型（不改语义），与
  //    storyboardShotMatchLogic.mapShotHits/mapBatchShotHits/buildSliceBody 解析口径对齐。
  /** POST /material/search/shots 入参（query 语义描述；min_duration_s 硬约束候选时长） */
  export interface SearchShotsRequest {
    query: string
    top_k?: number
    min_duration_s?: number
    exclude_parent_ids?: number[]
    include_sources?: string[]
  }
  /** 单条镜头命中（服务端 snake_case 原样；缺 parent_id 的条目解析层丢弃） */
  export interface ShotHitRaw {
    shot_id?: number
    parent_id?: number
    material_id?: number
    start_s?: number
    end_s?: number
    score?: number
    match_score?: number
    thumb_url?: string
    filename?: string
    name?: string
    title?: string
    reason?: string
    engine?: string
    note?: string
  }
  /** search/shots 响应（自由格式 → 容错解析 results|items|data|裸数组） */
  export interface SearchShotsResponse {
    results?: ShotHitRaw[]
    items?: ShotHitRaw[]
    data?: ShotHitRaw[]
    engine?: string
  }
  /** /material/search/shots/batch 逐镜入参（shot_index 服务端按此回填） */
  export interface BatchShotInput {
    shot_index: number
    visual: string
    audio?: string
    duration?: number
  }
  export interface BatchSearchShotsRequest {
    shots: BatchShotInput[]
    top_k?: number
    min_duration_s?: number
    exclude_parent_ids?: number[]
    include_sources?: string[]
  }
  /** batch 响应：可逐 shot_index 分组（内层再带 results/hits/items），亦可扁平列表 */
  export interface BatchShotsGroup {
    shot_index?: number
    parent_id?: number
    material_id?: number
    results?: ShotHitRaw[]
    hits?: ShotHitRaw[]
    items?: ShotHitRaw[]
  }
  export interface BatchSearchShotsResponse {
    results?: BatchShotsGroup[]
    items?: BatchShotsGroup[]
    data?: BatchShotsGroup[]
    engine?: string
  }
  /** POST /material/slice 入参（openapi SliceBody；秒→毫秒；shot_id 优先）。return_url 服务端默认
   *  false=直回二进制流，经桥调用须恒带 true（buildSliceBody）；/slice/task 客户端已不使用 */
  export interface SliceRequest {
    shot_id?: number
    material_id?: number
    start_ms: number
    end_ms: number
    handle_s?: number
    format?: string
    return_url?: boolean
  }
  /** slice 取件响应（return_url:true）：url=签名短链 /material/slice/file/{token}（≈600s，须立即
   *  取件）；meta.path 是服务端文件系统路径、客户端不可取。队列任务回填字段已随 /slice/task 移除 */
  export interface SliceResponse {
    file_url?: string
    url?: string
    expires_at?: number
    expires_in?: number
    meta?: Record<string, unknown>
    output?: string
    path?: string
    file?: string
    data?: Record<string, unknown>
  }
  /** GET /material/shots/status（require_lan_admin，非管理端常 403 → 客户端容错降级） */
  export interface ShotsStatusResponse {
    enabled?: boolean
    total_shots?: number
    indexed?: number
    pending?: number
    engine?: string
    detail?: string
    error?: string
  }
}

// M6/M8 条目⑥⑦：MontageAPI 命名空间原样迁至 ./server-api-montage（IRON-02 拆分，
// server-api.ts 收敛回 800 行内）；原位 re-export 保持既有引用路径不变。
// （export type：本仓 tsconfig 开启 isolatedModules，类型 re-export 必须显式标注）
export type { MontageAPI } from './server-api-montage'
// 智能混剪 Step4 AI 生成 BGM（/audio/gen/bgm + /audio/bgm/tags）
export type { AudioAPI } from './server-api-audio'

export namespace VSRAPI {
  // V3 S2 POST /vsr/enhance
  export interface EnhanceRequest {
    video:               Blob
    mode?:               'repair' | 'superres' | 'both'
    scale?:              '2x' | '3x' | '4x'
    fps?:                number
    denoise_strength?:   number        // 0-100
    face_restoration?:   boolean
    trim_start_sec?:     number
    trim_end_sec?:       number
  }
  export interface EnhanceResponse {
    task_id:               string
    estimated_wait_sec:    number
  }
  // M4 对齐 API-GUIDE Contract.Body_remove_subtitle_vsr_remove_post（POST /vsr/remove，
  // multipart）：video 为本地路径（主进程按字段名 file 读文件上传）；sub_areas 为
  // JSON 字符串——''=智能识别，[[ymin,ymax,xmin,xmax],...]=矩形（相对坐标），
  // [[[x,y]×4],...]=多边形（相对坐标）；mode 缺省由服务端按 sub_areas 推断。
  export interface RemoveRequest {
    video:                string
    inpaint_mode?:        'sttn_det' | 'sttn_auto' | 'lama' | 'propainter' | 'diffuseraser' | string
    sub_areas?:           string
    mode?:                'auto' | 'manual' | ''
    purpose?:             'subtitle' | 'watermark' | ''
    watermark_text?:      string
    mask_dilate?:         number        // 0~51，-1=使用服务端配置
    mask_expand_y?:       number        // 0~100，-1=使用服务端配置
    sttn_max_load_num?:   number        // 1~300
  }
  export type RemoveResponse = { task_id: string; [extra: string]: unknown }
}

export namespace ViralCloneAPI {
  // 仿爆款（Viral Clone）—— 端点请求/响应用开放字典（契约正文为 [key:string]: unknown），
  // 字段以原客户端 utils/viral_clone_client.py 实际调用为准：
  //   · POST /viral/clone/analyze  {video_path?/material_id?} → {structure?}
  //   · POST /viral/clone/plan     {structure, product_info} → {script?}
  //   · POST /viral/clone/flow     {product_info, material_id?/video_path?}
  //                              → {ok, structure?, script?, need_login?, captcha?, error?}
  //   · generate/montage/review（服务端 E-3.0 就绪后开放）→ {ok:false, reason}
  export type CloneBody = Record<string, unknown>
  export interface FlowRequest {
    product_info?: string
    material_id?: number | string
    video_path?: string
    [k: string]: unknown
  }
  export interface FlowResponse {
    ok?: boolean
    structure?: unknown
    script?: unknown
    need_login?: boolean
    captcha?: boolean
    need_download?: boolean
    error?: string
    reason?: string
    [k: string]: unknown
  }
  export interface AnalyzeRequest {
    video_path?: string
    material_id?: number | string
    [k: string]: unknown
  }
  export interface PlanRequest {
    structure: unknown
    product_info?: string
    [k: string]: unknown
  }
  // 工作流输入组件条目（原客户端 workflow_client normalize_server_workflow inputs）
  export interface WorkflowInput {
    key?: string
    kind?: string
    label?: string
    required?: boolean
    placeholder?: string
    options?: Array<string | [string, unknown]>
    [k: string]: unknown
  }
  // 视频编辑工作流（output_type="video"）
  export interface VideoWorkflow {
    workflow_id: string
    name?: string
    backend?: string
    description?: string
    instance_type?: string
    output_type?: string
    inputs?: WorkflowInput[]
    [k: string]: unknown
  }
}

export namespace RembgAPI {
  // 2026-09-07 契约对齐 POST /matting：同步接口（非任务模式），multipart file+model，
  // 响应为 PNG 二进制，主进程落盘到原图同目录后返 { path, bytes }
  export interface MattingRequest {
    image: string   // 本地图片路径（主进程按 multipart file 字段读取上传）
    model?: string  // 抠图模型（GET /matting/models 清单，默认 u2net）
  }
  export interface MattingResponse {
    path:  string   // 抠图结果 PNG 本地路径
    bytes: number
  }
}

export namespace VisionAPI {
  // V3 S3 POST /vision/reverse-prompt
  export interface ReversePromptRequest {
    file:         Blob          // jpg/png/webp/mp4
    count?:       number        // 1..8
    style?:       'general' | 'midjourney' | 'stable-diffusion' | 'product-photo' | string
    language?:    'zh' | 'en' | 'zh+en'
    frame_count?: number        // 视频关键帧数量
  }
  export interface PromptItem {
    zh:         string
    en:         string
    style_tags: string[]
  }
  export interface ReversePromptResponse {
    model:      string
    elapsed_ms: number
    prompts:    PromptItem[]
  }
}

export namespace DigitalHumanAPI {
  export interface GenerateRequest {
    model_id:     string
    script_text:  string
    voice_id?:    string
    background?:  string
    output_path?: string
  }
  export type GenerateResponse = { task_id: string; estimated_wait_sec: number }
}

export namespace AgentAPI {
  // S1 GET /agent/registry
  export type RegistryResponse = CapabilityRegistryItem[]

  // GET /agent/agents — 智能体列表（工作台快捷条/斜杠菜单数据源；
  // 响应自由格式：兼容 {agents:[…]} 与裸数组；exposed=False 由渲染层过滤）
  export interface AgentsItem {
    agent_id: string
    name?: string
    version?: string
    exposed?: boolean
    desc?: string
    description?: string
  }
  export type AgentsResponse = { agents?: AgentsItem[] } | AgentsItem[]

  // S2 POST /agent/tasks — 提交编排计划
  export interface SubmitTaskRequest {
    plan_id?:          string
    goal:              string
    product_context?:  Record<string, any>  // {brand, model, category, name, ...}
    capabilities?:     string[]             // 使用的能力 key
    priority?:         0 | 1 | 2
    requires_approval?: boolean
  }
  export interface SubmitTaskResponse {
    task_id:      string          // a_* 前缀
    status:       TaskStatus
    created_at:   string
    children?:    Array<{ id: string; key: string }>
  }

  // S3 GET /tasks/unified/{id} — 父子任务树扩展
  export interface TaskNode {
    id:                string     // a_* 或 c_* 前缀
    parent_task_id?:   string     // 根 = undefined
    title:             string
    goal?:             string     // 编排子步骤目标（服务端 children 字段）
    capability?:       string     // 编排子步骤能力 id（服务端字段）
    capability_key?:   string
    status:            TaskStatus
    progress?:         number     // 0-100
    stage?:            string
    children_progress?: Record<string, number>
    result_preview?:   string
    error_message?:    string
    requires_approval?: boolean
    waiting_reason?:   string     // 仅 status=waiting_user_input 时有值
    /** 派生状态（2026-09-01：根任务等待时 status 恒为 running，等待态在此字段——API-GUIDE） */
    derived_status?:   string
    /** 人审决策点（PRD-human-in-loop-choices：waiting_user_input 时服务端透出；
     *  结构防御解析在 decisionLogic.normalizePendingDecision，非法回退纯确认） */
    pending_decision?: unknown
    created_at:        string
    updated_at:        string
    children?:         TaskNode[]
  }

  // S6 POST /agent/artifacts
  export interface RegisterArtifactRequest {
    task_id:      string
    name:         string
    kind:         ArtifactItem['kind']
    path_or_url:  string
    metadata?:    Record<string, any>
  }
  export type RegisterArtifactResponse = ArtifactItem

  // ── 工作台 AI 对话真实链路（P1，契约核对自 API-GUIDE /agent/*）──

  /** POST /agent/chat 请求（JSON 分支；stream=false，max_rounds 服务端循环轮数） */
  export interface ChatRequest {
    message:              string
    /** OpenAI 风格历史（不含本轮 message，客户端 trimHistory 后传入） */
    history?:             Array<{ role: 'user' | 'assistant'; content: string }>
    agent_id?:            string
    model?:               string
    max_rounds?:          number
    /** 三档契约（2026-08-31）：chat=普通对话 / agent=编排自动执行 / plan=计划草稿待确认 */
    mode?:                'chat' | 'agent' | 'plan'
    /** 传则续接服务端持久化会话（素材池自动注入）；不传则新建并回显 */
    session_id?:          string
    /** 多租户隔离（主进程 getMachineId 注入 body，与 X-Machine-ID 头同值） */
    machine_id?:          string
    stream?:              boolean
  }

  /** 渲染层 → IPC 的 chat 请求（camelCase；agent-chat-ipc 负责映射上表 snake 契约字段） */
  export interface ChatIpcRequest {
    message:              string
    history?:             ChatRequest['history']
    agent_id?:            string
    model?:               string
    /** 轻量建会话用 1（原版 create_session 口径）；缺省主进程补 3 */
    maxRounds?:           number
    mode?:                'chat' | 'agent' | 'plan'
    sessionId?:           string
  }
  /** POST /agent/chat 响应 */
  export interface ChatResponse {
    reply:                string
    session_id?:          string
    /** mode=agent/plan 时返回编排任务 id */
    task_id?:             string
    /** 任务状态（agent=running / plan=pending_approval） */
    status?:              string
    /** 计划草稿（mode=plan 时返回，含 goal + steps） */
    plan?:                { goal: string; steps: Array<{ capability: string; params?: Record<string, any> }> }
    /** 确认端点（mode=plan 草稿响应携带，客户端 POST 确认后执行） */
    confirm?:             string
    attachments?:         any[]
    tool_calls?:          any[]
  }

  /** GET /agent/sessions 条目（machine_id 隔离） */
  export interface SessionItem {
    session_id:  string
    title?:      string
    updated_at?: string
    created_at?: string
    [k: string]: any
  }
  /** GET /agent/sessions?machine_id=&limit= 响应 */
  export interface SessionsResponse {
    sessions?:    SessionItem[]
    /** 兼容数组直返形态 */
    items?:       SessionItem[]
  }

  /** GET/POST /agent/sessions/{id}/attachments 条目（会话素材池） */
  export interface SessionAttachment {
    name:         string
    file_ref:     string
    media_type?:  string
    source?:      string
    added_at?:    string
  }
  /** GET /agent/sessions/{id}/attachments 响应 */
  export interface SessionAttachmentsResponse {
    attachments:  SessionAttachment[]
  }
  /** POST /agent/sessions/{id}/attachments 响应（multipart：file | material_id） */
  export interface SessionAttachmentAddResponse {
    attachment?:  SessionAttachment
    item?:        SessionAttachment
    attachments?: SessionAttachment[]
  }
}

export namespace TasksAPI {
  export interface UnifiedListRequest {
    types?:       UnifiedTaskType[]
    statuses?:    TaskStatus[]
    search?:      string
    created_from?: string
    created_to?:  string
    page?:        number
    page_size?:   number
  }
  export type UnifiedListResponse = PaginatedResponse<AgentAPI.TaskNode>
  export interface ProgressResponse {
    task_id:    string
    type:       UnifiedTaskType | string
    status:     TaskStatus
    progress:   number
    stage?:     string
    message?:   string
    result_url?: string
    error_message?: string
  }
}

export namespace ScheduledAPI {
  export interface CronItem {
    id:              string
    name:            string
    cron_expression: string
    payload:         Record<string, any>  // 提交到 agent/tasks 的请求
    enabled:         boolean
    last_run_at?:    string
    next_run_at?:    string
  }
  /**
   * 服务端定时任务执行记录（GET /scheduled/tasks，对齐原 scheduled_tasks_page.py 列字段：
   * id, task_type, title, params, status, progress, error_msg, result, created_at,
   * updated_at, completed_at）
   */
  export interface TaskExecRecord {
    id:           number | string
    task_type:    string
    title:        string
    params?:      Record<string, any>
    status:       string                              // pending/running/completed/failed
    progress:     number
    error_msg?:   string
    result?:      Record<string, any> | null          // 如 { video_url }（成片产出）
    created_at?:  string
    updated_at?:  string
    completed_at?: string
    score?:       number                              // 总分（评价类任务）
  }
}

export namespace StoryboardAPI {
  export interface Shot {
    index:       number
    shot_type?:  string          // 远景/中景/近景/特写
    duration_sec: number
    sfx?:        string
    description: string
    narration?:  string
    materials?:  Array<{
      type:       'local' | 'web_stock'
      path:       string
      thumb?:     string
      stock_id?:  string
      media_type: MaterialAPI.MaterialItem['media_type']
      width?:     number
      height?:    number
      duration?:  number
      author?:    string
      source?:    string
    }>
  }
  export interface Script {
    id?:             string
    title:           string
    source?:         'feishu' | 'manual' | 'ai'
    aspect_ratio?:   '9:16' | '16:9' | '1:1' | string
    product?:        { brand?: string; model?: string; category?: string; name?: string }
    shots:           Shot[]
    tags?:           string[]
    created_at?:     string
    updated_at?:     string
  }
}

export namespace SystemAPI {
  export interface LicenseVerifyRequest {
    activation_code: string
    machine_id:      string
  }
  export interface LicenseVerifyResponse {
    valid:       boolean
    expires_at?: string
    edition?:   'community' | 'professional' | 'enterprise' | string
    features?:  string[]
    message?:   string
  }
}
