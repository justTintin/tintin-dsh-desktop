<script setup lang="ts">
// TrackBatchBar.vue — 分镜 AI 生成组（2026-11-28 用户裁决：A-Roll 退役按镜制，
//   人物图与生成入口迁口播配音右栏 ArollPausePanel；本组件只余 AI 生成组）
// 自注入 shell（与面板同源状态）；进度行=标记数/完成/进行中/失败 就地汇总。
import { computed, inject } from 'vue'
import TButton from '@/components/common/TButton.vue'
import { copywritingMontageShellKey } from './copywritingMontageUiContext'

const shell = inject(copywritingMontageShellKey)!
const { shotMatBusy, shotMatMsgs, shotMatActiveGroup, shotBatchAI, shotMatStop, storyboards } = shell.s
/** 停止按钮只出现在跑批组的生成按钮旁（2026-11-27 用户裁决）。
 *  坑（1048 实机报障）：script computed 里 Ref 不自动解包——shotMatBusy/.value
 *  缺失时恒 truthy/恒不等，停止钮永远不渲染；模板里用会解包，script 里必须手动 */
const stopVisible = computed(() => shotMatBusy.value && shotMatActiveGroup.value === 'ai')
/** 完成对号=数据派生（2026-11-26 用户裁决：对号防丢失与漂移）——任一分镜 AI 轨有产物
 *  即亮（AI生成=slots.gen），跨步往返/重挂不丢 */
const kindDone = computed(() => storyboards.value.some((t) => t.shots.some((sh) => !!sh.slots?.gen?.local)))

function run(): void {
  void shotBatchAI()
}
</script>

<template>
  <div class="tbatch tbatch--ai">
    <span class="tbatch-title">AI 生成</span>
    <!-- 2026-11-26 用户裁决：生成按钮换行占整行；2026-11-27 用户裁决：生成中在旁就地停止 -->
    <div class="tbatch-run-row">
      <TButton class="tbatch-run" label="AI生成分镜" size="small" :disabled="shotMatBusy" :icon="kindDone ? 'check' : ''" @click="run" />
      <TButton v-if="stopVisible" class="tbatch-stop" label="停止" variant="secondary" size="small"
        title="停止等待：向服务端请求取消未完成任务，已生成的产物保留" @click="shotMatStop('ai')" />
    </div>
    <span v-if="shotMatMsgs.ai" class="tbatch-msg">{{ shotMatMsgs.ai }}</span>
  </div>
</template>

<style scoped>
.tbatch { display: flex; align-items: center; gap: var(--space-3, 12px); flex-wrap: wrap; padding: 4px 0;
  border: none; background: transparent; }
.tbatch-title { font-size: 13px; font-weight: 600; color: var(--foreground); flex: none; }
/* 生成按钮换行占整行（2026-11-26 用户裁决）；生成中右侧并排停止按钮（2026-11-27） */
.tbatch-run-row { flex: 1 1 100%; display: flex; align-items: center; gap: var(--space-3, 12px); }
.tbatch-run { flex: 1; }
.tbatch-stop { flex: none; }
.tbatch-msg { font-size: 12px; color: var(--muted-foreground); word-break: break-all; }
</style>
