// Executes at script-eval time — ALL bootstrap scripts' top levels run first,
// so installing the chrome/polyfill here is deterministic; apply()-time
// installation raced the __tintinViews registration and lost (dev17/dev18).
const tintinClient = (() => {
    // ── TinTin 侧栏视图（2026-09-23 用户实测修正；2026-10-16 用户裁决：创作模式
    // 独立视图置于运营工具之上，不再占用媒体工具网格卡位）─────────────
    // 原 conversation.session.header.actions 挂法有三个缺陷：仅会话内存在、
    // 靠右不居中、点击只弹小面板不切换视图。改为常驻居中 Tab 栏 + 主区视图
    // 覆盖层：工作台=harness 会话原生视图；创作/运营/媒体=覆盖层内由视图提供方
    // （window.__tintinViews 注册，media-bundle 挂 Vue 子应用）渲染。
    // ── TinTin 视图注册表(window 级单例,2026-10-19 析构-重装协议): 各 bundle 把视图
    // 提供方注册进来;原生面板正文(apply 里的 main 注册)按 id 挂载它们。
    // rc.5(2026-12-12) 起侧栏行改壳原生渲染(sidebar.panellist),旧 DOM 注入条已退役
    // (React 重渲染清注入行:挤行/丢行根因),会话框同步回归 DSH 默认(上下文条撤除)。
    function installTintinViews() {
      window.__tintinViews ??= {
        providers: new Map(),
        register(id, provider) { this.providers.set(id, provider); try { window.__tintinChrome?.onProvider?.(id) } catch { /* 未就绪 */ } },
        unregister(id) { this.providers.delete(id) },
      }
    }

    // ── WP-2 window.tintin polyfill：旧 preload 桥同签名重建，搬运视图零改动；
    // server.* → /tintin/ipc/*，进度事件改 jobId 轮询（主方案 §3.1）。命名空间
    // =Proxy：已知成员带浏览器可实现版本，未知成员转发 /tintin/ipc/<ns>:<method>
    // 让未桥调用按通道名响亮失败（铁律 7）；宿主白名单逐通道增长。
    function installTintinBridge() {
      if (window.tintin && window.tintin.__dshPolyfill) return // idempotent
      // ── 分面调用面（2026-11-14 用户裁决：素材创作/运营/媒体三面服务端地址分面
      // 独立）── activeCallScope 由 forSurface 的 wrapper 在同步调用段置位/复位；
      // call()/XHR/sse fetch 都在该同步段发起，此刻读取安全。白名单与 server-proxy.js
      // TINTIN_SURFACES 同步；宿主只认白名单面值，其余忽略（落全局解析链）。
      const TINTIN_SURFACES = ['ops', 'media']
      let activeCallScope = null
      const scopeHeaders = () => (activeCallScope ? { 'x-tintin-scope': activeCallScope } : {})
      const call = (channel, payload) =>
        // 通道名（server:get）的冒号是路径的一部分，不编码——host 按
        // /tintin/ipc/server:get 匹配（encodeURIComponent 会把 : 编成 %3A 失配）。
        fetch(`/tintin/ipc/${channel}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...scopeHeaders() },
          body: JSON.stringify(payload ?? {}),
        }).then(async (r) => {
          const j = await r.json().catch(() => ({}))
          if (!r.ok) {
            // 诊断打点（2026-09-27 405 报障）：渲染层→宿主这一跳的失败原本
            // 不落任何日志（宿主 ✗ warn 只覆盖宿主→服务端一段）。把状态与
            // body 形态带回 harness.log——body 是 {detail}（FastAPI 直答）、
            // {error}（宿主桥答）还是非 JSON，一望即知失败发生在哪一层。
            const bodyText = (() => { try { return JSON.stringify(j) } catch { return String(j) } })()
            try {
              // console 兜底：宿主不可达时 env:log 同样发不出去，DevTools 至少可见
              console.error(`[tintin][bridge] POST /tintin/ipc/${channel} -> ${r.status} ${bodyText.slice(0, 200)}`)
              void window.tintin?.env?.log?.({
                level: 'error',
                tag: 'bridge',
                message: `POST /tintin/ipc/${channel} -> ${r.status} body=${bodyText.slice(0, 300)}`,
              })
            } catch { /* 日志通道未就绪时静默，原始错误照常上抛 */ }
            throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { status: r.status })
          }
          return j.result
        })
      // ipcRenderer.invoke 位置参数→宿主单 JSON body 约定包成 {args}；回调参数（进度）不可序列化，按主方案走轮询剔除。
      const forwardArgs = (args) => Array.from(args, (a) => (typeof a === 'function' ? undefined : a))
      const namespaced = (ns, base) => new Proxy(base, {
        get: (target, prop) => {
          if (typeof prop !== 'string' || prop === 'then') return undefined
          const hit = target[prop]
          if (hit !== undefined) return hit
          return (...args) => call(`${ns}:${prop}`, { args: forwardArgs(args) })
        },
      })
      // Multipart 上传：XHR 原生 FormData multipart + 真实进度（fetch 不支持）；
      // 宿主 /tintin/upload 原样转发。onProgress(ratio 0..1) 可选。
      const serverUpload = (path, fields, onProgress, method) => new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        // 上游方法透传（默认 POST；frames 端点=PUT multipart——405 修复 2026-10-06）：
        // 传输层恒 POST /tintin/upload，上游方法经 query 带给宿主白名单转发
        const upstreamMethod = method === 'PUT' ? 'PUT' : 'POST'
        const methodQs = upstreamMethod === 'PUT' ? '&method=PUT' : ''
        xhr.open('POST', `/tintin/upload?path=${encodeURIComponent(path)}${methodQs}`)
        // 分面调用面（2026-11-14）：multipart 上传同样携带 x-tintin-scope
        for (const [hk, hv] of Object.entries(scopeHeaders())) xhr.setRequestHeader(hk, hv)
        if (typeof onProgress === 'function') {
          xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total) }
        }
        xhr.onload = () => {
          let j = null
          try { j = JSON.parse(xhr.responseText) } catch { /* non-json */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(j ? j.result : j)
          else reject(Object.assign(new Error((j && j.error) || `HTTP ${xhr.status}`), { status: xhr.status }))
        }
        xhr.onerror = () => reject(new Error('upload network error'))
        xhr.send(fields)
      })
      const server = namespaced('server', {
        get: (path, params) => call('server:get', { path, params }),
        post: (path, body, headers, timeout) => call('server:post', { path, body, headers, timeout }),
        put: (path, body, headers) => call('server:put', { path, body, headers }),
        delete: (path, params) => call('server:delete', { path, params }),
        upload: serverUpload,
        // SSE 进度流（2026-09-25 封面制作卡首发）：fetch 宿主 /tintin/sse 透传并
        // 解析，语义对齐 SRC server:sse——只认 data: 行、[DONE]→{done:true}、
        // JSON 失败透传原串、流结束补 {done:true}；退订 abort → 宿主关上游；
        // 离线=非 2xx → onError。具名 pump 收尾（审计以 IIFE 序列定位块尾，
        // 块内注释/代码不得提前出现该序列）。
        sse: (path, onEvent, onError) => {
          const ctrl = new AbortController()
          const emit = typeof onEvent === 'function' ? onEvent : () => {}
          const pump = async () => {
            try {
              const resp = await fetch(`/tintin/sse?path=${encodeURIComponent(path)}`, {
                signal: ctrl.signal,
                headers: { Accept: 'text/event-stream', ...scopeHeaders() },
              })
              if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`)
              const reader = resp.body.getReader()
              const decoder = new TextDecoder()
              let buffer = ''
              for (;;) {
                const { done, value } = await reader.read()
                if (done) break
                buffer += decoder.decode(value, { stream: true })
                const lines = buffer.split('\n')
                buffer = lines.pop() ?? ''
                for (const line of lines) {
                  if (!line.startsWith('data:')) continue
                  const data = line.slice(5).trim()
                  if (data === '[DONE]') {
                    emit({ done: true })
                    try { await reader.cancel() } catch { /* already closed */ }
                    return
                  }
                  try { emit(JSON.parse(data)) } catch { emit(data) }
                }
              }
              emit({ done: true })
            } catch (err) {
              if (ctrl.signal.aborted) return
              if (typeof onError === 'function') onError(err instanceof Error ? err : new Error(String(err)))
            }
          }
          pump().catch(() => { /* pump 已自捕获；兜底 onError 自身抛错 */ })
          return () => ctrl.abort()
        },

        // ── 命名通道（对照源 preload server 域逐个映射，2026-09-23 WP-1 续）──
        // 三类：HTTP 封装（方法+路径）、multipart 上传封装（File/Blob 进
        // FormData）、本地原生通道（lib/montage/ 已接线——命名方法 → 冒号
        // 通道，args 按源 invoke 的位置参数包一层）。未映射的本地通道
        // （montage:clearCache 等本地 fs 操作未搬）走 Proxy 转发 404，
        // 调用点 catch 降级。
        // ── 本地原生（lib/montage）──
        finalMix: (p, onProgress) => call('final:mix', { args: [p, undefined, onProgress] }),
        finalCollectOutputs: (dir) => call('final:collectOutputs', { args: [dir] }),
        finalFindSrt: (p) => call('final:findSrt', { args: [p] }),
        finalListResults: (dir) => call('final:listResults', { args: [dir] }),
        finalReadTiming: (p) => call('final:readTiming', { args: [p] }),
        jianyingExport: (p) => call('jianying:export', { args: [p] }),
        lutList: () => call('lut:list', { args: [] }),
        jyTemplatesList: (p) => call('jytpl:list', { args: [p] }),
        jyTemplatesSync: (p) => call('jytpl:sync', { args: [p] }),
        jyTemplatesDeleteServer: (p) => call('jytpl:deleteServer', { args: [p] }),
        // 2026-09-30：文字模板包「服务端→本机剪映」安装（进入剪映模板工具/第四步导出前自动触发）
        jyTemplatesInstall: (p) => call('jytpl:install', { args: [p] }),
        // 剪映模板页「字体（剪映）」分类（SRC preload jyfonts 域，2026-09-24 随卡片启用补映射）
        jyfontsScan: () => call('jyfonts:scan', { args: [] }),
        jyfontsServerList: () => call('jyfonts:serverList', { args: [] }),
        jyfontsUpload: (p) => call('jyfonts:upload', { args: [p] }),
        editorExportJianyingPackage: (p) => call('editor:exportJianyingPackage', { args: [p] }),
        bgmDownloadUrl: (p) => call('bgm:downloadUrl', { args: [p] }),
        voiceScanDir: (p) => call('voice:scanDir', { args: [p] }),
        voiceCloneBatch: (p, onProgress) => call('voice:cloneBatch', { args: [p, undefined, onProgress] }),
        voiceCloneBatchStop: (p) => call('voice:cloneBatchStop', { args: [p] }),
        voiceDubVideos: (p, onProgress) => call('voice:dubVideos', { args: [p, undefined, onProgress] }),
        voiceFonts: () => call('voice:fonts', { args: [] }),
        voiceFontFile: (p) => call('voice:fontFile', { args: [p] }),
        voiceSubtitleStyles: () => call('voice:subtitleStyles', { args: [] }),
        voiceExportAudio: (p) => call('voice:exportAudio', { args: [p] }),
        fancyListTemplates: () => call('fancy:listTemplates', { args: [] }),
        fancyServerTemplates: () => call('fancy:serverTemplates', { args: [] }),
        fancyEnsurePreviews: (p, onProgress) => call('fancy:ensurePreviews', { args: [p, undefined, onProgress] }),
        textfxServerTemplates: () => call('textfx:serverTemplates', { args: [] }),
        jyAudioSyncNow: () => call('jyaudio:syncNow', { args: [] }),
        jyAudioSyncStatus: () => call('jyaudio:status', { args: [] }),
        jyAudioSetEnabled: (enabled) => call('jyaudio:setEnabled', { args: [enabled] }),
        // ── HTTP 封装 ──
        llmChat: (payload) => call('server:post', { path: '/llm/chat/completions', body: payload }),
        llmModels: () => call('server:get', { path: '/v1/models' }),
        copywritingVoiceover: (payload) => call('server:post', { path: '/copywriting/voiceover', body: payload }),
        // 声音样本域（2026-09-24 补链：ttsVoicesSamples 未映射→样本试听复盘）。
        ttsVoicesSamples: (params) => call('server:get', { path: '/voice/samples', params: params ?? {} }),
        ttsQwen3Voices: () => call('server:get', { path: '/indextts/qwen3/voices' }),
        ttsUploadSample: (p, _onProgress) => call('tts:uploadSample', { args: [p] }),
        asrTranscribe: (p, _onProgress) => call('asr:transcribe', { args: [p] }),
        // TTS 生成（resp=json 模式）+ 音频落盘/下载 + 音频库上传（声音克隆域）
        ttsGenerate: (p) => call('tts:generate', { args: [p] }),
        ttsSaveAudio: (p) => call('tts:saveAudio', { args: [p] }),
        audioLibraryUpload: (p) => call('audio:libraryUpload', { args: [p] }),
        // 图片上传入服务端图库（2026-11-26 用户裁决：A-Roll 人物图改为上传而非手输 ID；
        // /api/storyboard/scripts/product-upload，字段 files，返回 {paths:[服务端绝对路径]}）
        uploadImage: (path) => call('server:uploadImage', { args: [path] }),
        arollGenerate: (p) => call('server:arollGenerate', { args: [p] }), // A-roll 一次上传直生成（图+声 multipart，1126）
        downloadResult: (path, savePath) => call('server:downloadResult', { args: [path, savePath] }),
        // 音频生成域三通道（2026-09-25 随音频生成卡出清 PENDING 白名单）：下载临时/
        // 归档落盘走宿主 httpRequest+fs（渲染层无请求能力），BGM 入库 multipart 由
        // 宿主读盘组装（相对 URL 的服务端基址解析在宿主 downloadTemp/archiveGen 内，
        // 生成结果的 /output 改写由 useAudioGen.toAbsolute 承担）。
        audioDownloadTemp: (p) => call('audio:downloadTemp', { args: [p] }),
        audioArchiveGen: (p) => call('audio:archiveGen', { args: [p] }),
        audioBgmUpload: (p) => call('audio:bgmUpload', { args: [p] }),
        // 图像抠图域（2026-09-25 随卡片启用补映射，SRC preload rembg 域）：
        // 模型列表走通用 GET，SRC rembg:models 的 {models} 归一化在此复刻
        // （离线 null/失败 → 组件用静态兜底，ImageMatting onMounted 同口径）；
        // 抠图提交是「multipart 上传 + 二进制 PNG 回包」，浏览器读不了 {path}
        // 本地文件、JSON 桥也驮不动二进制（字体冻结教训 5ee336c）——转发宿主
        // rembg:submit（读盘组 multipart、PNG 落盘原图旁、返 {path,bytes}）。
        // 上传进度事件不落桥（同 montage:split 口径），上传指示停在排队态直到完成。
        mattingModels: async () => {
          const res = await call('server:get', { path: '/matting/models' })
          const list = Array.isArray(res) ? res : (res && Array.isArray(res.models) ? res.models : [])
          return { models: list }
        },
        rembgSubmit: (p, _onProgress) => call('rembg:submit', { args: [p] }),
        skillsInstall: (id) => call('skills:install', { args: [id] }), // 客户端技能包落盘（2026-10-16 安装升级裁决）
        tasksProgress: (id) => call('server:get', { path: `/tasks/${encodeURIComponent(String(id ?? ''))}` }),
        tasksUnifiedItem: (id) => call('server:get', { path: `/tasks/unified/${encodeURIComponent(String(id ?? ''))}` }),
        materialList: (params) => call('server:get', { path: '/material/list', params: params ?? {} }),
        materialStockSearch: (payload) => call('server:post', { path: '/material/stock_search', body: payload }),
        audioGenBgm: (payload) => call('server:post', { path: '/audio/gen/bgm', body: payload }),
        audioGenSfx: (payload) => call('server:post', { path: '/audio/gen/sfx', body: payload }),
        // 仿爆款：multipart 上传本地视频到服务端 output/upload 区，返回 video_path（SRC preload viralCloneUpload；走通用 /tintin/upload + serverUpload 进度）
        viralCloneUpload: (p, onProgress) => {
          const fd = new FormData()
          for (const [k, v] of Object.entries(p || {})) {
            if (v === undefined || v === null) continue
            if (typeof File !== 'undefined' && v instanceof File) fd.append(k, v)
            else fd.append(k, String(v))
          }
          return serverUpload('/viral/clone/upload', fd, onProgress)
        },
        viralCloneAnalyze: (payload) => call('server:post', { path: '/viral/clone/analyze', body: payload }),
        viralClonePlan: (payload) => call('server:post', { path: '/viral/clone/plan', body: payload }),
        viralCloneFlow: (payload) => call('server:post', { path: '/viral/clone/flow', body: payload }),
        viralCloneGenerate: (payload) => call('server:post', { path: '/viral/clone/generate', body: payload }),
        viralCloneMontage: (payload) => call('server:post', { path: '/viral/clone/montage', body: payload }),
        viralCloneReview: (payload) => call('server:post', { path: '/viral/clone/review', body: payload }),
        // 即梦创作 CLI（2026-10-25 用户裁决；宿主通道 lib/dreamina-cli.js）
        dreaminaStatus: () => call('dreamina:status', { args: [] }),
        dreaminaCredit: () => call('dreamina:credit', { args: [] }),
        dreaminaGenerate: (p) => call('dreamina:generate', { args: [p] }),
        dreaminaQuery: (p) => call('dreamina:query', { args: [p] }),
        dreaminaTasks: (p) => call('dreamina:tasks', { args: [p] }),
        dreaminaLoginHeadless: () => call('dreamina:loginHeadless', { args: [] }),
        dreaminaLoginCheck: (p) => call('dreamina:loginCheck', { args: [p] }),
        dreaminaLogout: () => call('dreamina:logout', { args: [] }),
        // 三轴版本信息（2026-10-26 用户裁决；宿主通道 lib/version-info.js）
        tintinVersions: () => call('tintin:versions', { args: [] }),
        listServerWorkflows: (scope) => call('server:get', { path: '/workflows', params: { scope } }),
        // SRC preload L299-302：multipart POST /workflows/{id}/run（fields+__values JSON），返回 {task_id}
        runServerWorkflow: (workflowId, fields, onProgress) => {
          const fd = new FormData()
          fd.append('__values', JSON.stringify(fields && fields.__values ? fields.__values : {}))
          for (const [k, v] of Object.entries(fields || {})) {
            if (k === '__values') continue
            if (typeof File !== 'undefined' && v instanceof File) fd.append(k, v, k)
            else if (typeof Blob !== 'undefined' && v instanceof Blob) fd.append(k, v, k)
            else fd.append(k, String(v))
          }
          return serverUpload('/workflows/' + encodeURIComponent(workflowId) + '/run', fd, onProgress)
        },
        serverWorkflowStatus: (taskId) => call('server:get', { path: `/workflows/task/${encodeURIComponent(taskId)}` }),
        // multipart 上传族：payload 字段 → FormData（File/Blob 原样，标量转字符串）
        ...(() => {
          const uploadNamed = (path) => (payload, onProgress) => {
            const fd = new FormData()
            const p = payload ?? {}
            for (const [k, v] of Object.entries(p)) {
              if (v === undefined || v === null) continue
              if (typeof File !== 'undefined' && v instanceof File) fd.append(k, v)
              else if (typeof Blob !== 'undefined' && v instanceof Blob) fd.append(k, v, k)
              else fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
            }
            return serverUpload(path, fd, onProgress)
          }
          return {
            // 2026-09-24 修复：分割的 file 字段是 {path} 本地文件包装，浏览器读
            // 不了盘——转发宿主 montage:split 通道由宿主读盘组 multipart
            // （此前 JSON.stringify 成字符串上传，服务端 422 Expected UploadFile）。
            // 去水印字幕（SRC preload vsr:remove 契约；进度事件不落桥）
            vsrRemove: (p, _onProgress) => call('vsr:remove', { args: [p] }),
            montageSplit: (p, _onProgress) => call('montage:split', { args: [p] }),
            // 快速模式分析取件（2026-11-05 服务端 fast_mode：分割即返片段、逐镜分析延后；
            // 路径参数=分割 task_id，done=true 即终态含失败，服务端建议 3~5s 轮询）
            montageSplitAnalysis: (taskId) => call('server:get', { path: `/montage/split/analysis/${encodeURIComponent(String(taskId ?? ''))}` }),
            // Step2-4 本地合成族（2026-09-25 出清 PENDING：宿主 final-ipc.js 通道已就绪）
            trimEdgeClips: (p) => call('montage:trimEdgeClips', { args: [p] }),
            montageConcatClips: (p) => call('montage:concatClips', { args: [p] }),
            montageValidateFinal: (path) => call('montage:validateFinal', { args: [{ path }] }),
            montageDeleteBadFinal: (path) => call('montage:deleteBadFinal', { args: [{ path }] }),
            clearMontageCache: (dir) => call('montage:clearCache', { args: [{ dir }] }),
            montageConcat: uploadNamed('/montage/concat'),
            montageBgm: uploadNamed('/montage/bgm'),
            promptVideo: uploadNamed('/prompt/video'),
            materialOcr: uploadNamed('/material/ocr'),
          }
        })(),
        // 进度事件订阅不落桥（主方案 §3.1：进度走 jobId 轮询）。返回 no-op
        // 退订函数，保持源调用点 offXxx?.() 清理语义；无事件到达时调用方
        // 按各自兜底路径（轮询/完成态回写）推进。
        onVoiceProgress: () => () => {},
        fancyOnPreviewProgress: () => () => {},
      })

      // ── dialog：浏览器原生 <input type=file> 重建 ─────────────────────────
      // 在 Electron 渲染进程里 File.path 携带真实绝对路径，选择器行为与源
      // preload 一致（main.js dialog:* 契约：取消→null，否则路径/数组）；
      // 纯浏览器里路径不可得 → canceled(null) 退化。
      const pickInputFiles = (opts) => new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        if (opts?.multiple) input.multiple = true
        if (opts?.directory) input.setAttribute('webkitdirectory', '')
        const filters = opts?.filters
        if (Array.isArray(filters) && filters.length) {
          input.accept = filters.flatMap((f) => (f?.extensions || [])
            .map((e) => (String(e).startsWith('.') ? String(e) : '.' + String(e)))).join(',')
        }
        input.style.display = 'none'
        const done = (files) => { input.remove(); resolve(files) }
        input.addEventListener('change', () => done(Array.from(input.files || [])), { once: true })
        input.addEventListener('cancel', () => done([]), { once: true })
        document.body.appendChild(input)
        input.click()
      })
      // Electron 43 移除 File.path，经 preload 桥解析绝对路径。桥名以桌面壳
      // preload 的实际暴露为准（scripts/verify-bridge-surface.mjs 对账把关）：
      // 现行上游契约 __DSH_HOST_PATHS__.pathFor（0.2.1-rc.2 基线起）；fork 名
      // dshDesktopFilePath.forFile 与更早的 __DSH_DESKTOP_FILE_PATH__.getPathForFile
      // 仅作降级兜底（壳随包重打包生效前可短暂共存）。
      const pickedPath = (f) => {
        if (!f) return ''
        try {
          const viaBridge = window.__DSH_HOST_PATHS__?.pathFor?.(f)
            || window.dshDesktopFilePath?.forFile?.(f)
            || window.__DSH_DESKTOP_FILE_PATH__?.getPathForFile?.(f)
          if (typeof viaBridge === 'string' && viaBridge) return viaBridge
        } catch { /* 桥缺失走降级 */ }
        return f.path || ''
      }
      const dialog = namespaced('dialog', {
        // openFile 选中即登记（2026-10-08）：pickedPath 先等 media:unlock 落地
        // 再交出路径——消费方读取必然晚于登记，根除「登记与读取赛跑→403」。
        openFile: async (params) => {
          const p = pickedPath((await pickInputFiles({ filters: params?.filters }))[0]) || null
          if (p) { try { await call('media:unlock', { args: [p] }) } catch { /* 读取侧 403 暴露 */ } }
          return p
        },
        openFiles: async (params) => {
          const paths = (await pickInputFiles({ multiple: true, filters: params?.filters })).map(pickedPath).filter(Boolean)
          return paths.length ? paths : null
        },
        openDir: async () => {
          // 每次结果落 localStorage trace（tintin.openDir.lastTrace）：UI 在「已取消选择文件夹」时读取上屏，根目录失真取证不再只留控制台。
          const trace = (r) => { try { localStorage.setItem('tintin.openDir.lastTrace', JSON.stringify(r).slice(0, 600)) } catch (_) {} }
          const files = await pickInputFiles({ directory: true })
          const first = files[0]
          // Windows 扩展长度路径归一（\\?\C:\… 与 \\?\UNC\host\share\… → 常规形式；不归一会让尾段校验误杀合法长路径选择）
          const normWin = (p) => {
            let s = String(p || '').replace(/\\/g, '/')
            if (s.startsWith('//?/UNC/')) s = s.slice(8)
            else if (s.startsWith('//?/')) s = s.slice(4)
            return s
          }
          if (!first) { trace({ ok: false, why: 'cancel', files: 0 }); return null }
          const rel = String(first.webkitRelativePath || '').replace(/\\/g, '/')
          const abs = normWin(pickedPath(first))
          // 根目录推导（2026-11-06 连环事故总根因，一次修死「选 A 导 B/幽灵素材/整库导入」）：webkitRelativePath 首段=所选文件夹名，
          // 而绝对路径里该名只出现一次（属 root 段）——要剥的尾段=「rel 去掉首段后的剩余子路径」；旧实现剥整个 rel=多剥一层，
          // 根目录永远变成所选文件夹的父目录：选 K828 实扫整个素材入库（机械革命/GPROX2 误入皆源于此）。
          const slash = rel.indexOf('/')
          // 拒绝统一走 fail：trace 上屏 + console 留痕 + 返回 null；对不上宁可取消也绝不猜更大的根目录
          const fail = (why, detail) => { trace({ ok: false, why, files: files.length, ...(detail || {}) }); console.warn('[openDir] 取消：', why, JSON.stringify(detail || {})); return null }
          if (!abs || !rel || slash < 0) return fail('rel 缺少子路径', { rel, abs })
          const under = rel.slice(slash + 1) // 去掉首段（所选文件夹名）后的剩余子路径
          if (!abs.endsWith('/' + under)) return fail('abs 不以子路径结尾', { rel, abs })
          const root = abs.slice(0, abs.length - under.length - 1)
          if (!root || root.split('/').pop() !== rel.slice(0, slash)) return fail('root 名 ≠ 所选文件夹名', { rel, root })
          for (const f of files.slice(1)) {
            const r = String(f.webkitRelativePath || '').replace(/\\/g, '/')
            const a = normWin(pickedPath(f))
            if (!r || !a) continue
            if (!a.startsWith(root + '/')) return fail('交叉验证失败（桥路径不在根下）', { root, r, a })
            break // 首个可校验文件通过即可
          }
          trace({ ok: true, root, files: files.length })
          console.info('[openDir] 根目录=', JSON.stringify(root), '文件数=', files.length)
          return root
        },
        // 浏览器无保存对话框：恒 null（=取消）。2026-10-12 定案：宿主 bundle 跑在
        // Harness 子进程（纯 node）无 electron 对话框能力（两次实障）；原生保存
        // 对话框由桌面壳 preload 桥 dshDesktopSaveFilePicker 承担（壳随包重打包
        // 生效）；桥未就绪保持 null=取消。下载直落下载文件夹走 env.downloadsDir。
        saveFile: async (params) => {
          try {
            const picked = await window.dshDesktopSaveFilePicker?.pick?.(params)
            if (typeof picked === 'string' && picked) return picked
          } catch { /* 桥缺失/异常走取消 */ }
          return null
        },
        // 渲染层无 fs 遍历能力：转发宿主 dialog:collectVideos（递归收集目录内
        // 视频，自然序排序；2026-09-24 用户报障”拖入文件夹只进文件夹本身”——
        // 此前此处恒 []，渲染层回退把目录路径当素材推入）。
        collectVideos: (p) => call('dialog:collectVideos', { args: [p] }),
      })

      // ── shell：浏览器可承载的轻量动作；本地路径类动作无等价能力 ──────────
      // 源调用点均为 try/catch fire-and-forget 的锦上添花动作，这里不 reject，
      // 避免 void 调用点产生 unhandled rejection 噪音。
      const shell = namespaced('shell', {
        openExternal: (url) => { if (/^https?:\/\//i.test(String(url))) window.open(url, '_blank', 'noopener') },
        openItem: (path) => {
          const s = String(path || '')
          // 2026-09-24 修复：此前仅支持 http（本地目录点击无反应）——本地路径
          // 转发宿主 shell:openItem（explorer/open/xdg-open 按平台）。
          if (/^https?:\/\//i.test(s)) { window.open(s, '_blank', 'noopener'); return Promise.resolve({ ok: true }) }
          return call('shell:openItem', { args: [s] })
        },
        // 2026-09-25 补实：转发宿主 shell:revealInFolder（Windows explorer
        // /select、macOS open -R、Linux 打开所在目录）。源调用点为
        // fire-and-forget 锦上添花动作，catch 掉避免 void 调用点 unhandled
        // rejection 噪音。
        revealInFolder: (path) => call('shell:revealInFolder', { args: [path] }).catch(() => {}),
        showNotification: (title, body) => {
          try {
            if (typeof Notification === 'function') void new Notification(String(title ?? ''), { body: String(body ?? '') })
          } catch { /* 通知被拒/不可用：静默；错误另有 clientLog console 通道 */ }
        },
      })

      // ── ffmpeg / liveclip：宿主媒体/文件通道转发（WP-1 TINTIN_BIN_DIR 链路
      // 的消费端）。探测/抽帧/写文件在宿主落地前按 404 显式失败，调用点既有
      // catch/兜底显示（时长列 —、缩略图占位等），不阻断向导。
      const ffmpeg = namespaced('ffmpeg', {})
      const liveclip = namespaced('liveclip', {})
      // ── ytdlp：参考视频下载门（2026-09-25 随卡移植，SRC preload ytdlp 域）──
      // 策略在宿主 lib/ytdlp-logic.js、I/O 在 lib/ytdlp.js；cookies 由壳层浏览器
      // 引擎导出到交接目录后宿主自动前置 --cookies。进度事件不落桥（同
      // montage:split 口径）：download 阻塞到终态，onProgress 返回 no-op 退订
      // 保持源调用点 off() 语义。
      const ytdlp = namespaced('ytdlp', {
        status: () => call('ytdlp:status', { args: [] }),
        probe: (payload) => call('ytdlp:probe', { args: [payload] }),
        download: (payload) => call('ytdlp:download', { args: [payload] }),
        saveAs: (payload) => call('ytdlp:saveAs', { args: [payload] }),
        // 未登录引导（2026-09-28 用户裁决）：login_required 时一键经壳层回环打开内置浏览器
        openLoginBrowser: (payload) => call('ytdlp:openLoginBrowser', { args: [payload] }),
        onProgress: () => () => {},
      })
      // ── env.log：渲染层业务日志回流 host（C-6 闭环，2026-09-23 补）──────
      // 源链路 clientError → env:log IPC → logger.logError → 落盘+服务端上报；
      // 无 env 命名空间时 clientLog 退化 console.*（浏览器 DevTools，不落盘）。
      // 这里把 env.log 指到宿主 env:log 通道：host ctx.logger.error 落
      // harness.log（log-bridge），error 级再由 host 自动 POST /api/logs/upload。
      const env = namespaced('env', {
        log: (entry) => call('env:log', {
          args: [{
            level: entry?.level ?? 'info',
            tag: entry?.tag ?? 'renderer',
            message: entry?.message ?? '',
            ...(entry?.stack ? { stack: entry.stack } : {}),
          }],
        }),
        // 2026-09-24 补链：serverPing（SRC env-ipc.js pingServer 契约）——
        // context.ts/useAudioGen 等经它取服务端地址做媒体直连基址。
        serverPing: () => call('env:serverPing', { args: [] }),
        // 2026-12-12:serverUrl——解析链现值(视频剪辑「自定义服务」优先)。客户端不再
        // 承载 TinTin 服务端配置,这里只读现值(开机默认工作区 ensure 的门用它)。
        serverUrl: () => call('env:serverUrl', { args: [] }),
        // 固定缓存目录（$DSH_HOME/tintin/cache，2026-09-23 裁决不做设置项）——渲染层 readCacheDir 数据源。
        cacheDir: () => call('env:cacheDir', { args: [] }),
        // 清空固定缓存目录内容（设置卡「本地配置 → 立即清理」用）。
        clearCache: () => call('env:clearCache', { args: [] }),
        // 机器码（SRC env:getMachineId 契约 {ok,machineId}）——产品资料域以它拼
        // /api/product-library/clients/<machine_id> 路径（与 X-Machine-ID 头同值）。
        getMachineId: () => call('env:getMachineId', { args: [] }),
        // 系统下载文件夹。args[0]=文件名时返回 {path: 去重后完整目标}，缺省 {dir}。
        // 「下载直落下载文件夹」按钮的数据源（宿主纯 node 拼接 USERPROFILE）。
        downloadsDir: (fileName) => call('env:downloadsDir', { args: [fileName] }),
      })

      // ── media：预览解锁（2026-09-25 图像抠图卡引入）─────────────────────
      // /tintin/media 白名单根只覆盖缓存/工作区，用户自选目录的文件（原图与
      // 落盘在原图旁的抠图结果）预览需先经 media:unlock 单文件登记（存在性
      // 校验，宿主侧 FIFO 上限）。unlock 永不 reject——调用点全部 fire-and-forget。
      const media = namespaced('media', {
        unlock: (p) => call('media:unlock', { args: [p] }).catch(() => {}),
      })

      // ── context：会话上下文条 → 工作区 task.json（WP-5b，2026-09-25）────
      // 不改 dsh 底层的业务上下文注入：上下文条（conversation.input.accessory
      // slot）选中产品/素材/脚本后调用；宿主派生路径（TINTIN_WORKSPACE_DIR 或
      // Documents\tintin-workspace）并防御解析，agent 经自带 read 工具消费。
      const context = namespaced('context', {
        writeTask: (task) => call('context:writeTask', { args: [task] }),
      })
      // config:store — TinTin 自有配置存储（0.1.7 起设置服务拒写宿主插件条目）；读=自有存储∪profile config。
      const config = namespaced('config', {})

      window.tintin = {
        __dshPolyfill: true,
        server,
        dialog,
        shell,
        ffmpeg,
        liveclip,
        ytdlp,
        env,
        media,
        context,
        config,
        // OpenFilm 启动（2026-10-18 裁决：侧栏入口=独立窗口）：宿主通道同步
        // 技能/服务并启动 Studio（不弹系统浏览器），壳桥按地址开窗；无壳退化为新标签页。
        // namespaced 兜底转发（2026-10-21 根修）：createProject/stageAsset/writeFilm 原先
        // 没进这张表，导出必炸「is not a function」——未知成员按 openfilm:<name> 自动转发。
        openfilm: namespaced('openfilm', {
          studio: () => call('openfilm:studio', { args: [{}] }).then((r) => { if (!r?.url) throw new Error(r?.error || 'Studio 未启动'); return r }),
          // 导出到视频剪辑项目（2026-10-21）：让 Studio 打开指定项目并置为最近项目
          openProject: (payload) => call('openfilm:openProject', { args: [payload] }).then((r) => { if (r?.error) throw new Error(r.error); return r }),
        }),
      }
      // forSurface(scope) — 分面桥句柄（2026-11-14 用户裁决：三面服务端地址分面
      // 独立）：每个命名空间的函数成员在「本次调用期间」置 activeCallScope（同步
      // 段），请求即携带 x-tintin-scope 头，宿主按面解析地址（ALS 见 index.js 三个
      // IPC 入口包装）；非函数成员（__dshPolyfill 探测等）透传，未知面抛错。白名单
      // 与 server-proxy.js TINTIN_SURFACES 同步。
      window.tintin.forSurface = (scope) => {
        if (!TINTIN_SURFACES.includes(scope)) throw new Error(`Unknown tintin surface: ${scope}`)
        const wrap = (v) => typeof v === 'function'
          ? (...args) => { const prev = activeCallScope; activeCallScope = scope; try { return v(...args) } finally { activeCallScope = prev } }
          : (v && typeof v === 'object' ? new Proxy(v, { get: (t, p) => (typeof p === 'string' && p !== 'then' ? wrap(t[p]) : t[p]) }) : v)
        return new Proxy(window.tintin, { get: (t, p) => (typeof p === 'string' && p !== 'then' ? wrap(t[p]) : t[p]) })
      }
      console.info('[tintin] window.tintin polyfill installed')
    }

    // Generic settings RPC（同源 fetch 自带 harness 会话 cookie；describe/mutate 公开）。
    const settingsRpc = (method, args) => fetch(method === 'settings/describe' ? '/api/settings/describe' : '/api/settings/mutate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: `tintin-card-${Date.now()}`, method, payload: { args } }),
    }).then(async (r) => {
      const j = await r.json().catch(() => ({}))
      if (j?.result?.ok === false) throw new Error(j.result.error?.message ?? method)
      return j?.result?.value
    })

    // ── 服务端地址登记与存量清理(2026-11-01 用户裁决:DSH 模型回归 api-key 自配)──
    // 旧版在 Electron main 经 token→cookie 换会话走公开 RPC;宿主插件拿不到 web
    // token,而本 chrome 每次加载都带会话 cookie 且 settingsRpc 在位——移到
    // 这里,每次页面加载幂等执行:
    //   2026-09-30~10-31 形态曾在此自动注册 tintin-server provider(模型走服务端
    //   /llm)+接管默认模型+补占位凭据;2026-11-01 用户裁决客户端 DSH 模型改回
    //   用户自配 api-key(设置→模型),不再使用服务端 /llm —— 自动注册整段撤除,
    //   改为清理存量(provider/默认模型指向/占位凭据);默认工作区登记保留。
    function installTinTinProvisioning() {
      const rpc = (method, args) => fetch(`/api/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId: `tintin-provision-${Date.now()}`, method, payload: { args } }),
      }).then(async (r) => {
        const j = await r.json().catch(() => ({}))
        if (j?.result?.ok === false) throw new Error(j.result.error?.message ?? method)
        return j?.result?.value
      })
      const ensure = async () => {
        const log = (what) => console.info(`[tintin] provisioning: ${what}`)

        // 存量清理:一次性拆除旧形态写进 profile 的 tintin-server provider、默认
        // 模型指向与占位凭据。用户此后自配的模型(provider 已非 tintin-server)不动。
        try {
          const describe = await settingsRpc('settings/describe', {})
          const nsValue = (name) => describe?.namespaces?.find?.((n) => n?.ns === name)?.value
          if (nsValue('llm-pi-ai')?.providers?.['tintin-server'] !== undefined) {
            await settingsRpc('settings/mutate', {
              ns: 'llm-pi-ai',
              ops: [{ op: 'unset', path: ['providers', 'tintin-server'] }],
            })
            log('legacy tintin-server provider removed (DSH model now user-configured)')
          }
          if (nsValue('agent-default-model')?.provider === 'tintin-server') {
            // unset 整条 → 回落基础补丁默认(deepseek-official)
            await settingsRpc('settings/mutate', {
              ns: 'agent-default-model',
              ops: [{ op: 'unset', path: [] }],
            })
            log('default model reset (was tintin-server)')
          }
          try {
            const cred = await rpc('credentials/describe', { refs: ['TINTIN_SERVER_API_KEY'] })
            if (cred?.TINTIN_SERVER_API_KEY?.configured === true) {
              await rpc('credentials/unset', { ref: 'TINTIN_SERVER_API_KEY' })
              log('legacy TINTIN_SERVER_API_KEY placeholder removed')
            }
          } catch { /* credentials RPC unavailable — 忽略 */ }
        } catch { /* describe 失败 → 下次加载重试 */ }

        // 服务端地址现值经 env:serverUrl 取主进程解析链(2026-12-12 用户裁决:客户端
        // 不再承载 TinTin 服务端配置——第一位=视频剪辑「自定义服务」的地址,回退=存量
        // 存储的 server.url)。
        let serverUrl = ''
        try {
          const r = await window.tintin?.env?.serverUrl?.()
          const raw = r?.url
          if (typeof raw === 'string' && raw.length > 0) serverUrl = raw.replace(/\/+$/u, '')
        } catch { /* bridge absent → treat as unconfigured */ }
        if (serverUrl.length === 0) return // 未配置——去视频剪辑的「自定义服务」里配置

        // Workspace half(宿主先 mkdir,再走公开幂等 RPC)
        try {
          const r = await fetch('/tintin/workspace/ensure', { method: 'POST' })
          const j = await r.json().catch(() => ({}))
          if (r.ok && j?.result?.dir) {
            await rpc('workspace/create', { request: { path: j.result.dir } })
            log(`default workspace ensured: ${String(j.result.dir)}`)
          }
        } catch { /* UI 里仍可手动选择工作区 */ }
      }
      ensure().catch((e) => console.warn('[tintin] provisioning skipped:', e?.message ?? e))
    }

    // Install now (see header comment): the media bundle's factory registers
    // its view provider against __tintinViews, which must already exist.
    installTintinViews()
    installTintinBridge()
    installTinTinProvisioning()

    return { settingsRpc }
  })()

// ── 插件定义（factory 期执行；React 只在此处可用）────────────────────────
// 设置卡(2026-12-12 用户裁决撤除):曾挂 settings.plugin.item 的「TinTin 服务器」
// 卡(地址输入+测试连接+三轴版本)随「客户端不承载 TinTin 服务端配置」一并移除——
// 地址的唯一配置点=视频剪辑插件的「自定义服务」;客户端回归 stock(模型在
// 设置→模型 用 api-key 自配)。「本地配置」卡(缓存目录/清理)与本裁决无关,保留。
window.__ModuleLoader__.load({
  id: 'dsh-tintin-bundle',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    // 本地配置卡（2026-09-24 用户裁决：挂「通用设置」页 settings.general.item 插槽；
    // 缓存目录默认=本机工作区目录，「更改」弹目录选择器持久化 local.cacheDir）。
    function LocalConfigCard() {
      const [cacheDir, setCacheDir] = React.useState('')
      const [pickHint, setPickHint] = React.useState('')
      const [clearState, setClearState] = React.useState('idle') // idle|clearing|cleared|error
      React.useEffect(() => {
        window.tintin?.env?.cacheDir?.().then((res) => {
          if (res?.dir) setCacheDir(String(res.dir))
        }).catch(() => {})
      }, [])
      const clearCache = () => {
        setClearState('clearing')
        window.tintin?.env?.clearCache?.().then((res) => {
          setClearState(res && !res.error ? 'cleared' : 'error')
        }).catch(() => setClearState('error'))
      }
      // 更改（2026-09-24 用户裁决：弹原生文件夹选择框，选定路径写 TinTin 自有存储即时生效；
      // 桥名以桌面壳 preload 实际暴露为准（verify-bridge-surface 把关）：上游 __DSH_DIRECTORY_PICKER__.pick()，
      // 旧名 dshDesktopDirectoryPicker 仅降级兜底。
      const pickCacheDir = async () => {
        const picker = window.__DSH_DIRECTORY_PICKER__?.pick
          ? { pick: () => window.__DSH_DIRECTORY_PICKER__.pick() }
          : window.dshDesktopDirectoryPicker
        if (!picker?.pick) return
        try {
          const d = await picker.pick('选择本地缓存目录')
          if (!d) return // 取消
          await window.tintin?.config?.merge?.({ local: { cacheDir: String(d) } })
          setCacheDir(String(d))
          setPickHint('缓存目录已保存')
        } catch (e) {
          setPickHint(`保存失败：${String(e?.message ?? e)}`)
        }
        setTimeout(() => setPickHint(''), 2000)
      }
      return h('div', { style: { padding: '14px 0', display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('div', { style: { fontSize: '15px', fontWeight: 600 } }, '本地配置'),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' } },
            h('span', { style: { fontSize: '13px', fontWeight: 500 } }, '缓存目录'),
            h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary, #888)' } },
              '智能混剪、分割等生成的中间文件统一存放目录（默认为本机工作区目录，可更改）'),
            cacheDir && h('span', {
              title: cacheDir,
              style: { fontSize: '12px', fontFamily: 'monospace', color: 'var(--dsw-alias-label-secondary, #aaa)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            }, cacheDir),
            pickHint && h('span', { style: { fontSize: '12px', color: '#4ade80' } }, pickHint),
          ),
          h('button', {
            type: 'button', onClick: pickCacheDir, title: '选择新的缓存目录',
            style: {
              appearance: 'none', font: 'inherit', padding: '0 14px', height: '32px', cursor: 'pointer',
              border: '0.5px solid var(--dsw-alias-border-l4, #555)', borderRadius: '8px',
              background: 'var(--dsw-alias-bg-layer-3, transparent)', color: 'inherit',
            },
          }, cacheDir ? '更改' : '浏览…'),
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' } },
            h('span', { style: { fontSize: '13px', fontWeight: 500 } }, '缓存清理'),
            h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary, #888)' } },
              '释放临时文件与预览缓存占用的空间（下载结果默认存于上方缓存目录）'),
            clearState === 'cleared' && h('span', { style: { fontSize: '12px', color: '#4ade80' } }, '已清理'),
            clearState === 'error' && h('span', { style: { fontSize: '12px', color: '#f87171' } }, '清理失败：部分文件可能正被使用，请稍后重试'),
          ),
          h('button', {
            type: 'button', onClick: clearCache, disabled: clearState === 'clearing',
            style: {
              appearance: 'none', font: 'inherit', padding: '0 14px', height: '32px', cursor: 'pointer',
              border: '0.5px solid var(--dsw-alias-border-l4, #555)', borderRadius: '8px',
              background: 'var(--dsw-alias-bg-layer-3, transparent)', color: 'inherit',
            },
          }, clearState === 'clearing' ? '清理中…' : '立即清理'),
        ),
      )
    }

    return {
      name: 'dsh-tintin-bundle',
      inject: ['slots'],
      apply(ctx) {
        // 侧栏守卫把上游 panellist 行（0.2.1 的「自动化任务」）让给上游页面时，用它补一次主区选择。
        window.__tintinSelectPanel = (id) => { try { ctx.get('layout')?.selectPanel(id) } catch { /* layout not ready */ } }
        // 本地配置（缓存目录/清理）挂「通用设置」页（2026-09-24 用户裁决）
        ctx.slots.inject('settings.general.item', () => ctx.slots.register({ name: 'settings.general.item', id: 'tintin-local-config', order: -90 }, LocalConfigCard))

        // ── 原生侧栏面板（rc.5 一等注册,2026-12-12 旧 DOM 注入条退役）───────────
        // 同 upstream ui-schedule/ui-plugin-manager 的注册方式：sidebar.panellist 行
        // （id/order/label + 图标组件）+ 同 id 的 keyed main 页。行点击由壳内部
        // selectPanel 完成；选会话/新会话 = selectPanel(null) 回会话原生视图（=工作台）。
        // 视图正文来自 __tintinViews 注册表：ops/media 由 ops/media-bundle 注册，
        // openfilm/browser 由 dsh-tintin-client-ui 注册。KeepAlive = window 级常驻宿主
        // 元素，切走只把宿主摘离 React 专管容器，provider 不卸载（表单/步骤不丢，
        // 2026-09-24 裁决语义；此前挤一行的根因=克隆行插进了原 panelEntry 横排容器）。
        const registry = window.__tintinViews
        registry.holders ??= new Map()
        // 跨视图跳转桥：媒体工具文案混剪第 4 步仍调 __tintinChrome.open('openfilm')
        // （useCopywritingMontageStep4Openfilm.ts:90，可选链）——旧 chrome 退役后由面板选择承接。
        window.__tintinChrome = { open: (view) => { try { ctx.get('layout')?.selectPanel(`tintin-${view}`) } catch { /* layout not ready */ } } }
        // 行序接在原生行后（plugins=0、schedules=10）；图标=旧 GLYPHS 的 16×16 线稿。
        const TINTIN_PANELS = [
          { view: 'ops', label: '运营工具', order: 20, glyph: '<rect x="2" y="5.5" width="12" height="8" rx="1.5"/><path d="M6 5.5V4a1.5 1.5 0 0 1 1.5-1.5h1A1.5 1.5 0 0 1 10 4v1.5"/><path d="M2 8.5h12"/>' },
          { view: 'media', label: '媒体工具', order: 21, glyph: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6.8 5.9v4.2l3.6-2.1z"/>' },
          { view: 'openfilm', label: '视频剪辑', order: 22, glyph: '<rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="M2 6.2h12"/><path d="M4.6 4.85h.01M7 4.85h.01M9.4 4.85h.01M11.8 4.85h.01"/><path d="M6.9 8.3v3.1l2.9-1.55z"/>' },
          { view: 'browser', label: '浏览器', order: 23, glyph: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12"/><path d="M8 2c-1.8 1.6-2.8 3.7-2.8 6s1 4.4 2.8 6c1.8-1.6 2.8-3.7 2.8-6S9.8 3.6 8 2z"/>' },
        ]
        // 行图标组件：尺寸由壳传入（收起 18/展开 16），激活态涂装归壳——同 TaskManagerIcon。
        const panelIcon = (glyph) => ({ size }) => h('svg', {
          viewBox: '0 0 16 16', width: size, height: size, fill: 'none',
          stroke: 'currentColor', strokeWidth: 1, style: { display: 'block' },
          dangerouslySetInnerHTML: { __html: glyph },
        })
        // keyed main 页正文：挂载 = 把常驻宿主接进 React 专管容器；卸载 = 只摘离不卸载。
        // provider 迟到（后载插件注册）每 300ms 轮询补挂，挂上/失败即停；失败重进面板自然重试。
        const panelPage = (p) => () => {
          const ref = React.useRef(null)
          const [state, setState] = React.useState(() => (registry.providers.get(p.view) ? 'ready' : 'pending'))
          React.useEffect(() => {
            let holder = registry.holders.get(p.view)
            if (!holder) {
              holder = document.createElement('div')
              holder.style.cssText = 'width:100%;min-height:100%;box-sizing:border-box;'
              registry.holders.set(p.view, holder)
            }
            const host = ref.current
            const mountOnce = () => {
              if (holder.dataset.mounted) return 'ready'
              const provider = registry.providers.get(p.view)
              if (!provider) return 'pending'
              try { provider.mount(holder); holder.dataset.mounted = '1'; return 'ready' }
              catch (e) { console.error('[tintin] view mount failed', e); return 'failed' }
            }
            const next = mountOnce()
            setState(next)
            if (host && holder.parentNode !== host) host.appendChild(holder)
            let timer = null
            if (next === 'pending') {
              timer = setInterval(() => {
                const s = mountOnce()
                if (s !== 'pending') { clearInterval(timer); setState(s) }
              }, 300)
            }
            return () => {
              if (timer) clearInterval(timer)
              if (host && holder.parentNode === host) host.removeChild(holder)
            }
          }, [p.view])
          return h('div', { style: { width: '100%', height: '100%', overflow: 'auto' } },
            state !== 'ready' && h('div', {
              style: { padding: '48px 32px', color: 'var(--dsw-alias-label-tertiary, #8b8b88)', fontSize: '14px' },
            }, state === 'failed' ? '视图加载失败，请重试切换' : `${p.label}界面搬运中（视图提供方未注册）`),
            h('div', { ref, style: { width: '100%', minHeight: '100%', display: state === 'ready' ? 'block' : 'none' } }),
          )
        }
        for (const p of TINTIN_PANELS) {
          const panelId = `tintin-${p.view}`
          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist', id: panelId, order: p.order, label: () => p.label,
          }, panelIcon(p.glyph)))
          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main', key: panelId, inject: () => ({}),
          }, panelPage(p)))
        }

        // 首启向导已撤(2026-12-12 用户裁决:客户端不再承载 TinTin 服务端配置,回归 stock 首启)。

        // P0-V3 probe: proves this client module executed inside the workbench
        // renderer and that same-origin host routing answers it.
        fetch('/tintin/ping')
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then(
            (j) => console.info('[tintin] host ping ok', j),
            (e) => console.error('[tintin] host ping fail', e),
          )
      },
    }
  },
})
