<script setup lang="ts">
// ═══════════════════════════════════════════════════════════════
// CopywritingBgmPickDialog.vue — 智能混剪 Step4·BGM 选择弹窗（铁律 10 P4b，2026-09-19）
// 自 CopywritingStep4Panel.vue 逐字搬迁（IRON-02 五项 checklist）。
// 左栏音频库列表 + 右栏 AI 生成（useAudioGen 独立实例，与音频生成页互不影响，
// 2026-09-09 用户裁决）；2026-09-18 用户裁决：生成结果可直接确定应用，
// target 为空=回填全局 bgmPath，target=视频路径=指派该行逐行 BGM。
// ═══════════════════════════════════════════════════════════════
import { ref, computed, watch, inject } from 'vue'
import TButton from '@/components/common/TButton.vue'
import TSelect from '@/components/common/TSelect.vue'
import { useAudioGen } from '@/composables/useAudioGen'
import { copywritingMontageShellKey } from './copywritingMontageUiContext'
import { bgmAutoQueryOf } from '@/composables/copywritingMontageLogic'
import { pathBasename } from '@/composables/copywritingMontageLogic'

const shell = inject(copywritingMontageShellKey)!
const { setRowBgm, bgmPath, bgmName, downloadLibraryBgm, applyLibraryBgm, activeStoryboard } = shell.s

/** 本地路径 → 可播放 URL：统一走 utils/fileUrl 的 toFileUrl（polyfill 环境
 *  经宿主 /tintin/media 流式供给，不再 file:/// 直出——2026-09-24 修复） */
function toFileUrl(p: string): string {
  if (!p) return ''
  if (/^(https?|blob|data|file):/i.test(p)) return p
  return `/tintin/media?path=${encodeURIComponent(p)}`
}

// ── Step4 BGM 选择弹窗 + AI 生成 BGM（2026-09-09 用户裁决：复用音频生成页域，
//    独立实例与 AudioGen 页互不影响；AI 生成用「生成 BGM」同款结构化布局，
//    生成/选中后回填 bgmPath 本地混音链路）──
const ag = useAudioGen()
const {
  bgmStyle, bgmStyleOptions, bgmDuration, bgmBusy, bgmResultLabel, bgmUrl, bgmSaving,
  bgmLocal, generateBgm, saveBgmToLib, openBgmLocation,
  bgmMood, bgmMoodOptions, bgmScene, bgmSceneOptions,
  listQuery, listTag, listKind, LIST_KIND_OPTIONS, refreshKindOptions,
  listRows, listLoading, listError, listStat, listPageSize,
  pageLabel, canPrevPage, canNextPage,
  doSearch, goPrevPage, goNextPage, loadBgmTags,
  playingMid, listAudioEl, playListRow,
  toAbsolute,
} = ag

// 生成完成自动归档本地后回填 BGM 路径（混音/剪映导出走同一本地链路）
// 2026-09-18 用户裁决：AI 生成 BGM 集成进「选择 BGM」弹窗右栏——生成结果按弹窗当前
// 目标回填（target 非空=逐行指派到该视频；空=回填全局 bgmPath）
watch(bgmLocal, (p) => {
  if (!p) return
  const target = bgmPickDlg.value.target
  if (target) setRowBgm(target, p, pathBasename(p))
  else { bgmPath.value = p; bgmName.value = pathBasename(p) }
})

/** 生成面板内联播放条（2026-09-15 用户裁决：删「播放生成的 BGM」按钮，<audio controls>
 *  的 src 直挂就地播放；取源口径同原 playAgBgm——本地归档优先，未就绪回退在线 URL；
 *  src 变化时 audio 自动重载，新生成即播新文件） */
const agBgmAudioSrc = computed(() => bgmLocal.value
  ? toFileUrl(bgmLocal.value)
  : bgmUrl.value ? toAbsolute(bgmUrl.value) : '')

/** BGM 选择弹窗（2026-09-18 用户裁决：左栏音频库列表 + 右栏 AI 生成，2:1）。
 *  target='' 指派全局 BGM；target=视频路径 指派该视频逐行 BGM。 */
const bgmPickDlg = ref<{ show: boolean; target: string; pickedMid: string; busy: boolean; error: string }>({ show: false, target: '', pickedMid: '', busy: false, error: '' })
function openBgmPickDlg(target = ''): void {
  bgmPickDlg.value.show = true
  bgmPickDlg.value.target = target
  bgmPickDlg.value.pickedMid = ''
  bgmPickDlg.value.error = ''
  // 2026-09-10 用户裁决：BGM 选择弹窗默认分类「音乐」（列表状态与音频生成页共享，
  // 仅在打开弹窗时置分类并刷新，不影响音频生成页自身默认「全部」）；
  // 2026-09-24：打开时顺带刷新分类字典（/audio/categories，随库增长变化）
  void refreshKindOptions()
  // 2026-12-06 用户裁决「选择背景音乐时自动匹配、默认选中相应音乐」：打开弹窗即以
  // 激活分镜文案派生语义查询（旁白优先/画面兜底，截 120 字）搜索，并把第一条默认
  // 预选——用户可试听/改选后「确定」；无文案线索（仿视频等场景）回退既有默认列表。
  const autoQuery = bgmAutoQueryOf(activeStoryboard.value?.shots ?? [])
  if (autoQuery) listQuery.value = autoQuery
  if (listKind.value !== 'music') listKind.value = 'music'
  void (async () => {
    await doSearch()
    if (!bgmPickDlg.value.pickedMid) bgmPickDlg.value.pickedMid = listRows.value[0]?.mid ?? ''
  })()
  void loadBgmTags()
}
function confirmBgmPick(): void {
  if (bgmPickDlg.value.busy) return
  const target = bgmPickDlg.value.target
  // 2026-09-18 用户裁决：AI 生成结果可直接「确定」应用（无需先保存到 BGM 库再回左栏选）——
  // 未选左栏条目但右栏已生成本地文件时，直接按弹窗目标回填生成结果并关闭
  const it = listRows.value.find((r) => r.mid === bgmPickDlg.value.pickedMid)
  if (!it) {
    const gen = bgmLocal.value
    if (!gen) { bgmPickDlg.value.error = '请先在左栏选择音频，或在右栏生成 BGM'; return }
    if (target) setRowBgm(target, gen, pathBasename(gen))
    else { bgmPath.value = gen; bgmName.value = pathBasename(gen) }
    bgmPickDlg.value.show = false
    return
  }
  bgmPickDlg.value.busy = true
  bgmPickDlg.value.error = ''
  const done = (r: { path?: string; error?: string }): void => {
    bgmPickDlg.value.busy = false
    if (r && r.error) { bgmPickDlg.value.error = r.error; return }
    if (target && r && r.path) setRowBgm(target, r.path, it.filename || pathBasename(r.path))
    bgmPickDlg.value.show = false
  }
  if (target) void downloadLibraryBgm(it.mid).then(done)
  else void applyLibraryBgm(it.mid, it.filename).then(done)
}



defineExpose({ show: openBgmPickDlg })
</script>

<template>
      <div v-if="bgmPickDlg.show" class="modal-mask" @click.self="bgmPickDlg.show = false">
        <div class="modal modal-wide bgm-pick">
          <span class="modal-title">选择 BGM{{ bgmPickDlg.target ? '（当前视频）' : '（全局）' }}</span>
          <!-- 2026-09-18 用户裁决：左右 2:1 分栏——左=音频库列表，右=AI 生成 BGM -->
          <div class="bgm-pick-cols">
          <div class="bgm-pick-left">
          <div class="row">
            <input v-model="listQuery" class="input grow" placeholder="搜索音频（语义检索，如：激昂的背景音乐）" :disabled="listLoading" @keydown.enter="doSearch()" />
            <TButton label="搜索" :loading="listLoading" :disabled="listLoading" @click="doSearch()" />
          </div>
          <div class="row">
            <label class="label">分类:</label>
            <TSelect v-model="listKind" class="bgm-kind-select" :options="LIST_KIND_OPTIONS" :disabled="listLoading" @update:model-value="doSearch()" />
            <input v-model="listTag" class="input bgm-tag-input" placeholder="情绪/场景标签" :disabled="listLoading" @keydown.enter="doSearch()" />
          </div>
          <div class="bgm-pick-rows">
            <div v-if="!listLoading && !listError && !listRows.length" class="bgm-pick-state">暂无音频，试试调整筛选条件。</div>
            <div
              v-for="it in listRows"
              v-else
              :key="it.mid"
              class="bgm-pick-row"
              :class="{ picked: bgmPickDlg.pickedMid === it.mid, playing: playingMid === it.mid }"
              :title="`${it.filename}\n分类: ${it.kindName}\n时长: ${it.durStr}\n大小: ${it.sizeStr}${it.tagList.length ? `\n标签: ${it.tagList.join(' / ')}` : ''}`"
              @click="bgmPickDlg.pickedMid = it.mid"
              @dblclick="playListRow(it)"
            >
              <span class="bgm-pick-name" :title="it.filename">{{ it.filename }}</span>
              <!-- 2026-12-03：服务端分析标签徽章 -->
              <span v-if="it.tagList.length" class="bgm-tag-badges">
                <span v-for="tag in it.tagList.slice(0, 4)" :key="tag" class="bgm-tag-badge">{{ tag }}</span>
                <span v-if="it.tagList.length > 4" class="bgm-tag-badge bgm-tag-badge--more">+{{ it.tagList.length - 4 }}</span>
              </span>
              <span class="vd-tag muted-tag">{{ it.kindName }}</span>
              <span class="bgm-pick-meta">{{ it.durStr }}</span>
              <span class="bgm-pick-meta">{{ it.sizeStr }}</span>
              <span class="bgm-pick-act" role="button" title="试听" @click.stop="playListRow(it)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3l14 9-14 9V3z" /></svg>
              </span>
            </div>
          </div>
          <div class="row">
            <span class="muted" :title="listError || listStat">{{ listError || (listLoading ? '加载中...' : `${listStat} · 单击选中，双击或 ▶ 试听`) }}</span>
            <span class="grow"></span>
            <TButton label="上一页" variant="secondary" size="small" :disabled="!canPrevPage || listLoading" @click="goPrevPage()" />
            <span class="muted">{{ pageLabel }}</span>
            <TButton label="下一页" variant="secondary" size="small" :disabled="!canNextPage || listLoading" @click="goNextPage()" />
            <label class="label">每页:</label>
            <input v-model.number="listPageSize" class="input bgm-page-input" type="number" min="10" max="200" step="10" :disabled="listLoading" @change="doSearch()" />
            <audio v-show="playingMid" ref="listAudioEl" controls class="bgm-pick-audio" />
          </div>
          </div><!-- /bgm-pick-left -->
          <!-- 2026-09-18 用户裁决：右栏 = AI 生成 BGM（自原内联面板移入；生成结果按弹窗目标回填） -->
          <div class="bgm-pick-right">
            <div class="bgm-pick-right-title">AI 生成 BGM</div>
            <div class="row">
              <label class="label">风格:</label>
              <TSelect v-model="bgmStyle" class="ag-style-select" :options="bgmStyleOptions" :disabled="bgmBusy" />
            </div>
            <div class="row">
              <label class="label">时长(秒):</label>
              <input v-model.number="bgmDuration" class="input ag-num-input" type="number" min="5" max="30" step="5" :disabled="bgmBusy" />
            </div>
            <div class="row">
              <label class="label">情绪:</label>
              <TSelect v-model="bgmMood" class="ag-tag-select" :options="bgmMoodOptions" :disabled="bgmBusy" />
            </div>
            <div class="row">
              <label class="label">场景:</label>
              <TSelect v-model="bgmScene" class="ag-tag-select" :options="bgmSceneOptions" :disabled="bgmBusy" />
            </div>
            <div class="row agb-gen-row">
              <TButton label="生成 BGM" :loading="bgmBusy" :disabled="bgmBusy" @click="generateBgm()" />
            </div>
            <p v-if="bgmResultLabel" class="agb-result">{{ bgmResultLabel }}</p>
            <div class="row">
              <TButton label="保存到 BGM 库" variant="secondary" size="small" :loading="bgmSaving" :disabled="!bgmUrl || bgmSaving" @click="saveBgmToLib" />
              <TButton label="打开位置" variant="secondary" size="small" :disabled="!bgmLocal" title="在资源管理器中打开生成的 BGM 本地文件（outputs/ai_audio）" @click="openBgmLocation" />
            </div>
            <audio v-if="agBgmAudioSrc" :src="agBgmAudioSrc" controls class="bgm-pick-right-audio" />
            <p class="bgm-pick-right-tip">生成后自动落盘；可直接点「确定」应用{{ bgmPickDlg.target ? '到当前视频行' : '为全局 BGM' }}，无需先保存到 BGM 库。</p>
          </div><!-- /bgm-pick-right -->
          </div><!-- /bgm-pick-cols -->
          <div v-if="bgmPickDlg.error" class="error-msg">⚠ {{ bgmPickDlg.error }}</div>
          <div class="modal-actions">
            <TButton label="取消" plain @click="bgmPickDlg.show = false" />
            <TButton label="确定" :loading="bgmPickDlg.busy" :disabled="(!bgmPickDlg.pickedMid && !bgmLocal) || bgmPickDlg.busy" @click="confirmBgmPick" />
          </div>
        </div>
      </div>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }

.row.between { justify-content: space-between; }

.row.right { justify-content: flex-end; }

.row.left { justify-content: flex-start; }

.label, .card-title { font-size: 13px; font-weight: 600; color: var(--foreground); }

.muted { color: var(--muted-foreground); font-size: 12px; }

.error-msg { color: var(--danger, #e74c3c); font-size: 12px; }

.input { height: 32px; padding: 0 10px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--foreground); outline: none; font-size: 13px; }

.input:focus { border-color: var(--primary); }

.input.grow { flex: 1; min-width: 120px; }

.row-deleted td {
  color: var(--muted-foreground); text-decoration: line-through;
  background: rgba(231, 76, 60, 0.12);
}

/* 弹窗（产品信息 / 口播文案查看） */
.modal-mask {
  position: fixed; inset: 0; z-index: 1002; display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,.7);
}

.modal {
  display: flex; flex-direction: column; gap: 12px; width: 440px; max-width: 90vw; max-height: 80vh;
  padding: 20px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg);
}

.modal-wide { width: 600px; }

/* 口播弹窗三块 1:1:1（2026-09-11 用户裁决）：左列=内嵌产品选择区（其内部
   列表 : 详情预览 = 对半），右列=填写表单——列表 : 详情 : 表单 ≈ 1 : 1 : 1 */
.modal-pick { width: 80vw; max-width: 90vw; height: 80vh; }

.pick-right .modal-field { flex: 0 0 auto; }

/* 2026-09-09 用户裁决：字段换行（label 上、输入框下占满整行） */
.pick-right .modal-field--stack { flex-direction: column; align-items: stretch; gap: 6px; }

.pick-right .modal-field--stack label { width: auto; }

.pick-right .modal-field--stack :deep(.input) { width: 100%; flex: none; }

.pick-right .modal-field.modal-extra { flex: 1 1 auto; min-height: 0; }

/* 2026-09-09 用户裁决：补充卖点与上方输入框左右对齐（占满整行），高度弹性填满
  剩余空间（不出现右侧滚动条） */
.pick-right .modal-textarea--tall { min-height: 0; height: auto; flex: 1 1 auto; width: 100%; }

/* 生成/取消与右侧表单贴底（2026-09-09 裁决：预览确认按钮已删，点行即选） */
.pick-right .modal-actions { margin-top: auto; }

.pick-right .modal-actions--split { justify-content: stretch; gap: 12px; }

.pick-right .modal-actions--split :deep(.t-button) { flex: 1 1 0; }

.modal-textarea--tall { min-height: 220px; }

.modal-title { font-size: 15px; font-weight: 600; }

.modal-field { display: flex; align-items: center; gap: 8px; }

.modal-field label { width: 64px; flex: none; font-size: 13px; }

.modal-field.modal-extra { align-items: flex-start; }

.modal-textarea {
  flex: 1; min-height: 72px; padding: 8px; background: var(--surface-container);
  border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--foreground);
  font-size: 13px; font-family: inherit; resize: vertical; outline: none;
}

.modal-textarea:focus { border-color: var(--primary); }

.modal-copy { min-height: 300px; }

.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }

/* 参考文案（2026-09-11 用户裁决：单行 input 显示不全 → 两行高度，可纵向拉伸）。
   源序必须在 .input 之后（同特异性覆盖其 height:32px / padding:0 10px） */
.ref-text {
  height: auto; min-height: 52px; padding: 6px 10px;
  line-height: 1.5; font-family: inherit; resize: vertical;
}

.vd-tag { flex: none; font-size: 12px; }

.muted-tag { width: 48px; color: var(--muted-foreground); }

/* AI 生成 BGM 面板（音频生成页「生成 BGM」同款布局，2026-09-09 用户裁决） */
.ag-style-select { width: 160px; flex: none; }

.ag-tag-select { width: 150px; flex: none; }

.ag-num-input { width: 72px; flex: none; }

.agb-gen-row { justify-content: flex-end; }

.agb-result { margin: 0; font-size: 12px; color: var(--muted-foreground); white-space: pre-line; }

/* BGM 选择弹窗（音频生成页左栏同款） */
.bgm-pick { width: min(1200px, 94vw); }

.bgm-kind-select { width: 170px; flex: none; }

.bgm-tag-input { max-width: 140px; }

.bgm-page-input { width: 64px; }

.bgm-pick-audio { height: 30px; max-width: 220px; }

.bgm-pick-rows {
  height: min(420px, 50vh); overflow-y: auto;
  border: 1px solid var(--border); border-radius: var(--radius-md);
  display: flex; flex-direction: column;
}

.bgm-pick-state { padding: 24px 16px; text-align: center; font-size: 12px; color: var(--muted-foreground); }

.bgm-pick-row {
  display: flex; align-items: center; gap: 8px;
  flex: 0 0 auto; height: 36px; padding: 0 12px;
  border-bottom: 1px solid var(--border); cursor: pointer;
}

.bgm-pick-row:last-child { border-bottom: none; }

.bgm-pick-row:hover { background: var(--surface-container); }

.bgm-pick-row.picked { background: var(--surface-container); box-shadow: inset 3px 0 0 var(--primary); }

.bgm-pick-row.playing { color: var(--primary); }

.bgm-pick-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }

.bgm-pick-meta { font-size: 12px; color: var(--muted-foreground); flex: none; }

.bgm-pick-act {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; border-radius: var(--radius-sm);
  color: var(--primary); flex: none; cursor: pointer;
}

.bgm-pick-act:hover { background: var(--surface-container-high); }

/* 2026-09-18 用户裁决：选择 BGM 弹窗左右 2:1 分栏（左=音频库列表，右=AI 生成 BGM） */
.bgm-pick-cols { display: flex; gap: var(--space-3); align-items: stretch; }

.bgm-pick-left { flex: 2 1 0; min-width: 0; display: flex; flex-direction: column; gap: var(--space-2); }

.bgm-pick-right {
  flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: var(--space-2);
  padding-left: var(--space-3); border-left: 1px solid var(--border);
}

.bgm-pick-right-title { font-size: 13px; font-weight: 600; color: var(--foreground); }

.bgm-pick-right .row { gap: 6px; }

.bgm-pick-right .ag-style-select,
.bgm-pick-right .ag-tag-select,
.bgm-pick-right .ag-num-input { width: auto; flex: 1 1 auto; min-width: 0; }

.bgm-pick-right-audio { width: 100%; height: 36px; }

.bgm-pick-right-tip { margin: 0; font-size: 11px; color: var(--muted-foreground); }

/* 2026-12-03：BGM 选择弹窗行内标签徽章 */
.bgm-tag-badges {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 1 auto;
  overflow: hidden;
  min-width: 0;
}
.bgm-tag-badge {
  display: inline-block;
  padding: 0 5px;
  font-size: 10px;
  line-height: 16px;
  border-radius: 3px;
  white-space: nowrap;
  background: color-mix(in srgb, var(--primary) 12%, transparent);
  color: var(--primary);
}
.bgm-tag-badge--more {
  background: var(--surface-container);
  color: var(--muted-foreground);
}
</style>