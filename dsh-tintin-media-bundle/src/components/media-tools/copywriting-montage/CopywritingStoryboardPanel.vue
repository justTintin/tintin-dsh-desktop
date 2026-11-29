<script setup lang="ts">
// ═══════════════════════════════════════════════════════════════
// CopywritingStoryboardPanel.vue — 文案智剪 第 2 步「分镜脚本」（2026-11-29 用户裁决步骤重排）
// 专门负责：画幅比例 + 「✨ AI 生成分镜脚本」+ 分镜卡逐镜编辑。
// 前置=第 1 步已完成文案与声音克隆（分镜时长按已克隆声音的真实时长生成）。
// 分镜脚本展示与编辑复用共享组件 CopywritingStoryboard（mode=edit 全量形态）。
// ═══════════════════════════════════════════════════════════════
import { inject } from 'vue'
import { copywritingMontageShellKey } from './copywritingMontageUiContext'
import CopywritingStoryboard from './CopywritingStoryboard.vue'
import VdStepBar from '../VdStepBar.vue'

const shell = inject(copywritingMontageShellKey)!
const { step, go, steps } = shell
// 默认展开分镜卡由 CopywritingStoryboard 的 mode=edit watch 负责（2026-11-30 用户裁决）
</script>

<template>
  <VdStepBar :step="step" :steps="steps" @go="go" />
  <section class="card">
    <CopywritingStoryboard mode="edit" />
  </section>
</template>

<style scoped>
.card { display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-5); background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); }
</style>
