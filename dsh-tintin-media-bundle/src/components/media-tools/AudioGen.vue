<script setup lang="ts">
// ═══════════════════════════════════════════════════════════════
// AudioGen.vue — 音频生成（媒体工具·音频组；2026-09-25 用户裁决移植）
// SRC components/media-tools/AudioGen.vue 1:1（搬运基线 SRC 9ca9050）。
// 移植原客户端 audio_material_page.py：左列 = 「全部」tab 音频列表
// （语义搜索 + 分类过滤 + 双击试听 + 分页）；右列 = 「AI 生成」两组
// （BGM MusicGen / 音效 AudioLDM2）上下排列。
// 移植差异（仅两处）：
//   ① 本地归档播放：SRC 手拼 file:/// URL（原客户端 file:// 页面可用）——
//      移植版 http 页面禁止 file:// 子资源，改走 toFileUrl（polyfill 下即
//      /tintin/media 流式；归档在 cacheDir/outputs/ai_audio，白名单根内）。
//   ② 分类下拉默认值：共享 composable 为 BGM 弹窗默认 'music'，本卡按 SRC
//      口径回置 ''（全部）并在挂载时刷新服务端分类字典。
// ═══════════════════════════════════════════════════════════════
import { computed, onMounted } from 'vue'
import TButton from '@/components/common/TButton.vue'
import TSelect from '@/components/common/TSelect.vue'
import { useAudioGen } from '@/composables/useAudioGen'
import { toFileUrl } from '@/utils/fileUrl'

const s = useAudioGen()
const {
  bgmStyle, bgmStyleOptions, bgmDuration, bgmBusy, bgmResultLabel, bgmUrl, bgmSaving,
  bgmLocal, openBgmLocation,
  generateBgm, saveBgmToLib,
  sfxPrompt, sfxDuration, sfxBusy, sfxResultLabel, sfxUrl, sfxSaving,
  sfxLocal, openSfxLocation,
  generateSfx, saveSfxToLib,
  toAbsolute,
  // 音频列表（原「全部」tab）
  listQuery, listTag, listKind, LIST_KIND_OPTIONS,
  listRows, listLoading, listError, listStat, listPageSize,
  pageLabel, canPrevPage, canNextPage,
  doSearch, goPrevPage, goNextPage,
  // 2026-09-05 用户裁决合并：「标签」下拉已删——生成与入库统一用「风格」（bgmStyle）
  loadBgmTags, refreshKindOptions,
  bgmMood, bgmMoodOptions, bgmScene, bgmSceneOptions,
  playingMid, listAudioEl, playListRow,
  downloadRow, deleteRow,
  kindOverrides, setRowKind,
  // 2026-12-03 用户裁决：多选 + 底部批量删除
  selectedCount, toggleSelectRow, isSelectedRow, selectPageAllRows, clearRowSelection, deleteSelectedRows,
} = s

// ── 行内分类下拉（本地覆盖，见 useAudioGen 铁律注释）──
const KIND_EDIT_OPTIONS = [
  { value: '', label: '未分类' },
  { value: 'sfx', label: '音效' },
  { value: 'voice', label: '配音' },
  { value: 'music', label: '音乐' },
]
function kindValueOf(it: { mid: string; kindCode: string }): string {
  return kindOverrides.value[it.mid] ?? it.kindCode
}

// ── 生成面板内联播放条（2026-09-15 用户裁决：删「播放生成的」按钮，<audio controls>
//    的 src 直挂就地播放；取源口径同原 playBgm/playSfx——本地归档优先，未就绪回退在线 URL；
//    src 变化时 audio 自动重载，新生成即播新文件。移植差异①：本地路径经 toFileUrl）──
const bgmAudioSrc = computed(() => bgmLocal.value
  ? toFileUrl(bgmLocal.value)
  : bgmUrl.value ? toAbsolute(bgmUrl.value) : '')
const sfxAudioSrc = computed(() => sfxLocal.value
  ? toFileUrl(sfxLocal.value)
  : sfxUrl.value ? toAbsolute(sfxUrl.value) : '')

/** 进入页面：回置 SRC 默认分类（全部）→ 刷新服务端分类字典 → 拉列表 + BGM 标签体系 */
onMounted(() => {
  listKind.value = ''
  void refreshKindOptions().then(() => doSearch())
  void loadBgmTags()
})
</script>

<template>
  <section class="audio-gen">
    <!-- 搜索+分类整宽一行（2026-12-07 用户裁决：跨左右两列占满到最右，对齐
         视频/图片 tab 筛选条形态；语义检索框吃剩余宽度，搜索钮收在最右） -->
    <div class="list-search">
      <input
        v-model="listQuery"
        class="text-input"
        type="text"
        placeholder="搜索音频（语义检索，如：激昂的背景音乐）"
        :disabled="listLoading"
        @keydown.enter="doSearch()"
      />
      <label class="row-label">分类:</label>
      <TSelect v-model="listKind" class="kind-select" :options="[...LIST_KIND_OPTIONS]" :disabled="listLoading" @update:model-value="doSearch()" />
      <input
        v-model="listTag"
        class="text-input tag-input"
        type="text"
        placeholder="情绪/场景标签"
        :disabled="listLoading"
        @keydown.enter="doSearch()"
      />
      <TButton label="搜索" variant="primary" :loading="listLoading" :disabled="listLoading" @click="doSearch()" />
    </div>

    <!-- ═══ 左栏：音频列表（原「全部」tab） ═══ -->
    <aside class="list-pane">
      <div class="list-rows">
        <div v-if="!listLoading && !listError && !listRows.length" class="list-state">暂无音频，试试调整筛选条件。</div>
        <button
          v-for="it in listRows"
          v-else
          :key="it.mid"
          class="list-row"
          :class="{ active: playingMid === it.mid }"
          type="button"
          :title="`${it.filename}\n分类: ${it.kindName}\n时长: ${it.durStr}\n大小: ${it.sizeStr}${it.tagList.length ? `\n标签: ${it.tagList.join(' / ')}` : ''}`"
          @dblclick="playListRow(it)"
        >
          <!-- 2026-12-03 用户裁决：行首多选勾选框（外层行是 button，用 span[role=checkbox] 避免嵌套交互元素） -->
          <span
            class="row-check"
            :class="{ 'row-check--on': isSelectedRow(it) }"
            role="checkbox"
            tabindex="-1"
            :aria-checked="isSelectedRow(it)"
            title="选择"
            @click.stop="toggleSelectRow(it)"
            @dblclick.stop
            @keydown.enter.stop="toggleSelectRow(it)"
          >
            <svg v-if="isSelectedRow(it)" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
          </span>
          <span class="row-name" :title="it.filename">{{ it.filename }}</span>
          <!-- 2026-12-03：服务端分析标签徽章 -->
          <span v-if="it.tagList.length" class="row-tags">
            <span v-for="tag in it.tagList.slice(0, 4)" :key="tag" class="tag-badge">{{ tag }}</span>
            <span v-if="it.tagList.length > 4" class="tag-badge tag-badge--more">+{{ it.tagList.length - 4 }}</span>
          </span>
          <select
            :class="['row-kind', 'kind-edit', 'kind--' + (kindValueOf(it) || 'none')]"
            :value="kindValueOf(it)"
            :title="`修改分类：${it.filename}`"
            @change="setRowKind(it, ($event.target as HTMLSelectElement).value)"
            @click.stop
            @dblclick.stop
          >
            <option v-for="o in KIND_EDIT_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
          <span class="row-meta">{{ it.durStr }}</span>
          <span class="row-meta">{{ it.sizeStr }}</span>
          <!-- 2026-09-04 用户裁决：行内增加 播放/下载 按钮（单击触发，不与双击试听冲突） -->
          <!-- 外层行是 button，内层用 span[role=button]（HTML 不允许嵌套 button） -->
          <!-- 2026-09-05 用户裁决：换统一 Lucide SVG 图标（与 TButton/全程序同一套，替代 ▶⤓✕ 字符） -->
          <span class="row-act" role="button" tabindex="-1" title="播放" @click.stop="playListRow(it)" @dblclick.stop @keydown.enter.stop="playListRow(it)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3l14 9-14 9V3z" /></svg>
          </span>
          <span class="row-act" role="button" tabindex="-1" title="下载" @click.stop="downloadRow(it)" @dblclick.stop @keydown.enter.stop="downloadRow(it)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>
          </span>
          <!-- 2026-09-05 用户裁决：行内删除（DELETE /audio/library/{id}，连源文件一并删除） -->
          <span class="row-act row-act--danger" role="button" tabindex="-1" title="删除" @click.stop="deleteRow(it)" @dblclick.stop @keydown.enter.stop="deleteRow(it)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </span>
        </button>
      </div>

      <!-- 2026-09-05 用户裁决（纠正）：统计+提示独占一行（原样一行）；换页/播放条/每页设置单独一行 -->
      <div class="list-page">
        <span class="page-stat" :class="{ 'page-stat--error': listError }" :title="listError || listStat">{{ listError || (listLoading ? '加载中...' : `${listStat} · 双击试听或点行内 ▶ 播放`) }}</span>
        <div class="page-controls">
          <TButton label="上一页" variant="secondary" size="small" :disabled="!canPrevPage || listLoading" @click="goPrevPage()" />
          <span class="page-label">{{ pageLabel }}</span>
          <TButton label="下一页" variant="secondary" size="small" :disabled="!canNextPage || listLoading" @click="goNextPage()" />
          <!-- 试听播放条居中于「下一页」与「每页」之间（2026-09-04 用户裁决） -->
          <div class="list-player">
            <!-- 用 v-show（而非 v-if）让 audio 常驻：首次双击时 ref 已就绪，避免 v-if 首挂载时
                 listAudioEl 为 null 导致第一次试听静默失败（只有第二次才有效） -->
            <audio v-show="playingMid" ref="listAudioEl" controls class="inline-audio" />
          </div>
          <label class="row-label">每页:</label>
          <input
            v-model.number="listPageSize"
            class="num-input num-input--sm"
            type="number"
            min="10"
            max="200"
            step="10"
            :disabled="listLoading"
            @change="doSearch()"
          />
        </div>
      </div>

      <!-- 2026-12-03 用户裁决：多选底部操作条（全选本页/取消/删除所选，与图视一致） -->
      <div class="list-select">
        <button class="sel-btn" type="button" :disabled="!listRows.length" @click="selectPageAllRows()">全选本页</button>
        <button class="sel-btn" type="button" :disabled="!selectedCount" @click="clearRowSelection()">取消全选</button>
        <span class="sel-info">已选 {{ selectedCount }} 项</span>
        <span class="flex-spacer" />
        <button class="sel-btn sel-btn--danger" type="button" :disabled="!selectedCount" title="删除选中的音频（同时删 NAS 源文件，不可恢复）" @click="deleteSelectedRows()">删除所选{{ selectedCount ? `（${selectedCount}）` : '' }}</button>
      </div>
    </aside>

    <!-- ═══ 右栏：AI 生成两组上下排列 ═══ -->
    <div class="gen-pane">
      <!-- 组1：生成 BGM -->
      <div class="gen-group">
        <h2 class="group-title">生成 BGM</h2>

        <!-- 2026-09-05 最终裁决：纯结构化口径 {style,mood,duration}，无描述输入——
             GUIDE 无 prompt 字段（服务端自组 prompt），保留描述框=假功能 -->
        <div class="params-row">
          <label class="row-label">风格:</label>
          <!-- 2026-09-05 用户裁决合并：风格生成/入库两用（入库 style='auto' 时传空）；
               候选 = 自动 + 服务端 /audio/bgm/tags style 组（分类由服务端固定'配乐'） -->
          <TSelect v-model="bgmStyle" class="style-select" :options="bgmStyleOptions" :disabled="bgmBusy" />
          <label class="row-label row-label--gap">时长(秒):</label>
          <!-- 2026-09-05 用户裁决：客户端生成 BGM 时长限制 30 秒内，最高选 30 -->
          <input v-model.number="bgmDuration" class="num-input" type="number" min="5" max="30" step="5" :disabled="bgmBusy" />
        </div>

        <!-- 2026-09-05 用户裁决：情绪/场景精控下拉（服务端 /audio/bgm/tags 的 mood/scene 组；保存随 mood/scene 字段上传） -->
        <div class="params-row">
          <label class="row-label">情绪:</label>
          <TSelect v-model="bgmMood" class="tag-select" :options="bgmMoodOptions" :disabled="bgmBusy" />
          <label class="row-label row-label--gap">场景:</label>
          <TSelect v-model="bgmScene" class="tag-select" :options="bgmSceneOptions" :disabled="bgmBusy" />
        </div>

        <!-- 2026-09-04 用户裁决：生成按钮独立一行（参数行不再拼按钮，避免挤压） -->
        <div class="params-row gen-row">
          <span class="flex-spacer" />
          <TButton label="生成 BGM" variant="primary" :loading="bgmBusy" :disabled="bgmBusy" @click="generateBgm()" />
        </div>

        <div v-if="bgmBusy" class="gen-progress"><div class="gen-progress-bar" /></div>

        <p v-if="bgmResultLabel" class="result-label">{{ bgmResultLabel }}</p>

        <div class="action-row">
          <TButton label="保存到 BGM 库" variant="secondary" size="small" class="action-btn" :loading="bgmSaving" :disabled="!bgmUrl || bgmSaving" @click="saveBgmToLib" />
          <!-- 打开位置（条目14，对照 btn_ai_bgm_open L1692-1695：归档成功后可用） -->
          <TButton label="打开位置" variant="secondary" size="small" class="action-btn" :disabled="!bgmLocal" title="在资源管理器中打开生成的 BGM 本地文件（outputs/ai_audio）" @click="openBgmLocation" />
          <audio v-if="bgmAudioSrc" :src="bgmAudioSrc" controls class="inline-audio" />
        </div>
      </div>

      <!-- 组2：生成音效 -->
      <div class="gen-group">
        <h2 class="group-title">生成音效</h2>

        <div class="prompt-row">
          <label class="row-label">描述:</label>
          <input
            v-model="sfxPrompt"
            class="text-input"
            type="text"
            placeholder="描述你想要的音效，如：门铃声、打字声、雨声、爆炸效果"
            :disabled="sfxBusy"
            @keydown.enter="generateSfx()"
          />
        </div>

        <div class="params-row">
          <label class="row-label">时长(秒):</label>
          <input v-model.number="sfxDuration" class="num-input" type="number" min="1" max="15" :disabled="sfxBusy" />
        </div>

        <!-- 生成按钮独立一行（同 BGM 组口径） -->
        <div class="params-row gen-row">
          <span class="flex-spacer" />
          <TButton label="生成音效" variant="primary" :loading="sfxBusy" :disabled="sfxBusy" @click="generateSfx()" />
        </div>

        <div v-if="sfxBusy" class="gen-progress"><div class="gen-progress-bar" /></div>

        <p v-if="sfxResultLabel" class="result-label">{{ sfxResultLabel }}</p>

        <div class="action-row">
          <TButton label="保存到音效库" variant="secondary" size="small" class="action-btn" :loading="sfxSaving" :disabled="!sfxUrl || sfxSaving" @click="saveSfxToLib" />
          <!-- 打开位置（对照 btn_ai_sfx_open L1748-1751） -->
          <TButton label="打开位置" variant="secondary" size="small" class="action-btn" :disabled="!sfxLocal" title="在资源管理器中打开生成的音效本地文件（outputs/ai_audio）" @click="openSfxLocation" />
          <audio v-if="sfxAudioSrc" :src="sfxAudioSrc" controls class="inline-audio" />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.audio-gen {
  width: 100%;
  /* 2026-11-14 用户裁决：吃满 .mlib-au（flex 子项），滚动收进列表区与右栏，
     搜索栏/翻页/播放条钉死不随整页漂（原 height:100% + align-items:start
     让右栏内容把整页撑出滚动条） */
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(360px, 7fr) 3fr; /* 2026-12-03 用户裁决：左右 7:3（原 6:4） */
  gap: var(--space-4);
  align-items: stretch;
}

/* ── 左栏：音频列表 ── */
.list-pane {
  display: flex;
  flex-direction: column;
  /* 2026-09-05 用户裁决：一屏 20 条——gap/padding 收紧（12/8），纵向开销让给列表区 */
  gap: var(--space-2);
  min-height: 0;
  /* 2026-11-14 用户裁决：左边外框不需要——去左栏卡片底/框/圆角/内衬，列表平铺 */
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 0;
}
/* 搜索+分类整宽一行（2026-12-07 用户裁决：提出左栏、grid 跨两列占满到最右，
   对齐视频/图片 tab 筛选条形态；窄窗口允许换行不溢出；语义检索框吃剩余宽度，
   分类/标签固定宽，搜索钮收最右） */
.list-search {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.list-search .text-input { flex: 1 1 auto; min-width: 180px; }
.list-search > .tag-input { flex: 0 0 140px; min-width: 0; }
.kind-select { width: 170px; }

.list-rows {
  display: flex;
  flex-direction: column;
  /* 2026-11-14 用户裁决：列表吃掉左栏全部剩余高度（原 600px 定高+内框废除），
     滚动只发生在列表区；小窗口给地板高度防压没 */
  flex: 1 1 auto;
  min-height: 120px;
  overflow-y: auto;
}
.list-state {
  padding: var(--space-6) var(--space-4);
  text-align: center;
  font-size: var(--font-size-body);
  color: var(--muted-foreground);
}
.list-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  /* 2026-09-05 四次裁决：行高 36px（用户指定；此前 34px 对齐 --size-input-height token），
     行内分类下拉 height:100% 跟随撑满 */
  /* 根因修复（2026-09-05 用户实测抓出）：.list-rows 是固定高度 flex 纵向容器，
     行未设 flex-shrink:0 → 20×36=720 > 600 被压缩到 ~30px/行，
     导致此前 31/34/36px 三轮改动实际渲染全部无效（始终 ≈600/20）。 */
  flex: 0 0 auto;
  height: 36px;
  padding: 0 var(--space-3);
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--border);
  color: var(--foreground);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background var(--duration-fast);
}
.list-row:last-child { border-bottom: none; }
.list-row:hover { background: var(--surface-container); }
/* 2026-09-05 用户裁决（美化 1+2+3）：
   ②播放行强调 = 主色左边条 + 淡主色底；
   ③文件名加粗 + 行 hover 变主色（暗示可双击试听） */
.list-row.active {
  background: color-mix(in srgb, var(--primary) 10%, transparent);
  box-shadow: inset 3px 0 0 var(--primary);
}
/* 2026-12-03 用户裁决：行首多选勾选框 */
.row-check {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border);
  border-radius: 3px;
  color: #fff;
  cursor: pointer;
}
.row-check--on { background: var(--primary); border-color: var(--primary); }
/* 2026-12-03 用户裁决：多选底部操作条 */
.list-select {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding-top: var(--space-1);
}
.sel-btn {
  height: 26px;
  padding: 0 var(--space-3);
  background: var(--surface-container);
  color: var(--foreground);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  font-size: 12px;
  cursor: pointer;
}
.sel-btn:hover:not(:disabled) { border-color: var(--primary); color: var(--primary); }
.sel-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.sel-btn--danger { color: var(--destructive, #e5484d); border-color: color-mix(in srgb, var(--destructive, #e5484d) 45%, transparent); }
.sel-btn--danger:hover:not(:disabled) { background: var(--destructive, #e5484d); color: #fff; border-color: var(--destructive, #e5484d); }
.sel-info { font-size: 12px; color: var(--muted-foreground); }
.row-name {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  transition: color var(--duration-fast);
}
.list-row:hover .row-name { color: var(--primary); }
.row-kind {
  flex: 0 0 auto;
  width: 102px; /* 2026-09-05 用户裁决：胶囊再拉长 1/2（68→102px） */
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground);
  background: var(--surface-container);
  border-radius: var(--radius-md);
  padding: 0 var(--space-2);
  white-space: nowrap;
}
/* 行内分类下拉（本地覆盖）。2026-09-05 五次裁决：固定 32px（36px 行内上下各留 4px） */
select.row-kind {
  height: 32px;
  border: 1px solid var(--border);
  cursor: pointer;
  outline: none;
  transition: border-color var(--duration-fast), background var(--duration-fast);
}
select.row-kind:hover { border-color: var(--primary); }
select.row-kind:focus { border-color: var(--primary); }
/* 2026-09-05 用户裁决（美化①）：分类胶囊按类型着色，替代全灰一片
   音乐=淡蓝 / 音效=淡绿 / 配音=淡紫 / 未分类=中性灰；文字同色系加深保证对比度 */
select.row-kind.kind--music { background: color-mix(in srgb, #3b82f6 14%, transparent); color: #2563eb; border-color: transparent; }
select.row-kind.kind--sfx { background: color-mix(in srgb, #10b981 14%, transparent); color: #059669; border-color: transparent; }
select.row-kind.kind--voice { background: color-mix(in srgb, #8b5cf6 14%, transparent); color: #7c3aed; border-color: transparent; }
select.row-kind.kind--none { background: var(--surface-container); color: var(--muted-foreground); border-color: transparent; }
select.row-kind.kind--music:hover, select.row-kind.kind--sfx:hover,
select.row-kind.kind--voice:hover, select.row-kind.kind--none:hover { border-color: var(--primary); }
.row-meta { flex: 0 0 auto; width: 48px; text-align: right; color: var(--muted-foreground); }

/* 2026-12-03：服务端分析标签徽章行 */
.row-tags {
  flex: 0 1 auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  overflow: hidden;
  min-width: 0;
}
.tag-badge {
  display: inline-block;
  padding: 0 5px;
  font-size: 10px;
  line-height: 16px;
  border-radius: 3px;
  white-space: nowrap;
  background: color-mix(in srgb, var(--primary) 12%, transparent);
  color: var(--primary);
}
.tag-badge--more {
  background: var(--surface-container);
  color: var(--muted-foreground);
}

/* 行内 播放/下载/删除 图标按钮（2026-09-05 用户裁决：去边框去底色的 ghost 样式，
   32px 热区不变，图标本体加大到 18px——之前只是框大图标小） */
.row-act {
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--foreground);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  transition: background var(--duration-fast), color var(--duration-fast);
}
.row-act:hover { background: var(--surface-container); color: var(--primary); }
/* 删除按钮：hover 红色警示（2026-09-05 用户裁决新增） */
.row-act--danger:hover { color: var(--destructive, #ef4444); }

/* 2026-09-05 用户裁决（纠正）：统计+提示独占一行；换页/播放条/每页设置单独一行
   2026-11-14 用户裁决：翻页+试听播放条钉在左栏底部（列表 flex 吃满后自然沉底） */
.list-page { flex-shrink: 0; display: flex; flex-direction: column; gap: 4px; }
.page-stat {
  min-width: 0;
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.page-stat--error { color: var(--danger, #dc2626); }
/* 翻页控件组右缘对齐左栏|右栏分割线（2026-12-07 用户裁决：与素材库图视/在线
   tab 分页贴分割线右对齐同口径）；统计行仍居左 */
.page-controls { display: flex; align-items: center; gap: var(--space-2); justify-content: flex-end; }
.page-label { font-size: 12px; color: var(--muted-foreground); }
.flex-spacer { flex: 1 1 auto; }

/* 试听播放条：居中于「下一页」与「每页」之间（2026-09-04 用户裁决） */
.list-player {
  flex: 1 1 auto;
  display: flex;
  justify-content: center;
  min-width: 0;
}
.inline-audio { width: 100%; max-width: 420px; height: 32px; }

/* ── 右栏：生成面板上下排列 ── */
.gen-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
  /* 2026-11-14 用户裁决：右栏超高时自己滚，不再把整页撑出滚动条 */
  min-height: 0;
  overflow-y: auto;
}

/* 分组框（对照原 QGroupBox；占满整行） */
.gen-group {
  width: 100%;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  padding: var(--space-5) var(--space-6); /* 2026-09-04 用户裁决：面板内留白加宽 */
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.group-title {
  margin: 0 0 var(--space-1);
  font-size: var(--font-size-h3);
  font-weight: 700;
  color: var(--foreground);
}

/* 行布局（对照原 QHBoxLayout） */
.prompt-row,
.params-row,
.gen-row,
.action-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

/* 生成按钮独立行：右对齐（flex-spacer 顶开），与参数行保持呼吸间距 */
.gen-row { margin-top: var(--space-1); }
.row-label {
  font-size: var(--font-size-body);
  color: var(--foreground);
  white-space: nowrap;
}
.row-label--gap { margin-left: var(--space-3); }

.text-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 34px;
  padding: 0 var(--space-3);
  background: var(--surface-container);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  color: var(--foreground);
  font-size: var(--font-size-body);
  outline: none;
  transition: border-color var(--duration-fast), box-shadow var(--duration-fast);
}
.text-input::placeholder { color: var(--muted-foreground); }
.text-input:focus { border-color: var(--primary); box-shadow: 0 0 0 2px var(--ring); }
.text-input:disabled { opacity: 0.6; }

.style-select { width: 120px; }
.tag-select { width: 150px; }

.num-input {
  width: 84px;
  height: 34px;
  padding: 0 var(--space-2);
  background: var(--surface-container);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  color: var(--foreground);
  font-size: var(--font-size-body);
  outline: none;
  transition: border-color var(--duration-fast), box-shadow var(--duration-fast);
}
.num-input--sm { width: 68px; height: 28px; }
.num-input:focus { border-color: var(--primary); box-shadow: 0 0 0 2px var(--ring); }
.num-input:disabled { opacity: 0.6; }

/* 不定进度条（对照原 QProgressBar setRange(0,0)） */
.gen-progress {
  height: 4px;
  border-radius: 999px;
  background: var(--surface-container);
  overflow: hidden;
}
.gen-progress-bar {
  height: 100%;
  width: 40%;
  border-radius: 999px;
  background: var(--primary);
  animation: gen-indeterminate 1.2s ease-in-out infinite;
}
@keyframes gen-indeterminate {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(350%); }
}

/* 结果标签（对照原 muted_text WordWrap 多行）；预留两行高度避免生成后跳动 */
.result-label {
  margin: 0;
  min-height: 40px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted-foreground);
  white-space: pre-line;
  word-break: break-all;
}

.action-row { flex-wrap: wrap; }
/* 2026-09-04 用户裁决：播放/保存两按钮平分剩余宽度 */
.action-row .action-btn { flex: 1 1 0; min-width: 0; }
.action-row .inline-audio { width: 100%; max-width: none; flex-basis: 100%; }

/* 响应式：窄屏退化为上下堆叠 */
@media (max-width: 980px) {
  .audio-gen { grid-template-columns: 1fr; }
}
</style>
