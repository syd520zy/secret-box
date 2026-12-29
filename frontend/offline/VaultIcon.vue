<script setup lang="ts">
defineProps<{ name: string }>()
declare const __ICONS__: Record<string, string>
const icons = __ICONS__
const paths: Record<string, string> = {
  copy: 'M8 8h12v13H8zM4 16H3V3h12v1',
  close: 'M6 6l12 12M6 18L18 6',
  back: 'M19 12H4m7-7-7 7 7 7',
  arr: 'M9 6l6 6-6 6',
  find: 'M17 17l4 4 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
  folder: 'M3 6h7l2 2h9v12H3z M3 10h18',
  move: 'M3 6h7l2 2h9v12H3z M8 14h8m-3-3 3 3-3 3',
  camera: 'M3 8h4l2-3h6l2 3h4v12H3z M15 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  photo: 'M3 4h18v16H3z M3 17l6-6 5 5 3-3 4 4 M16 9h.1',
  plus: 'M4 12h16M12 4v16',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5z M12 15v2',
  eye: 'M2 12Q12-2 22 12Q12 26 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  yes: 'M4 13l5 5L20 6',
  资料: 'M4 6h16v14H4zM4 10h16M10 14h4',
  提醒: 'M6 11a6 6 0 0 1 12 0l2 6H4zM10 21h4M12 4V3',
  我的: 'M16 8a4 4 0 1 0-8 0 4 4 0 1 0 8 0M4 21a8 6 0 0 1 16 0Z',
  助手: 'M5 17a5 5 0 010-10A7 7 0 0119 8a5 5 0 010 10M12 22V11M8 15l4-4 4 4',
}
</script>
<template>
  <svg
    v-if="paths[name]"
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.45"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path :d="paths[name]" />
  </svg>
  <svg
    v-else-if="icons[name] && ['contract', 'matter', 'anniversary', 'exchange', 'address'].includes(name)"
    aria-hidden="true"
    viewBox="0 0 1024 1024"
    fill="currentColor"
  >
    <path :d="icons[name]" />
  </svg>
  <svg v-else aria-hidden="true" viewBox="0 0 48 48" stroke-linecap="round" stroke-linejoin="round">
    <g v-if="name === 'card'" fill="#1CB0F6">
      <rect x="4" y="10" width="40" height="29" rx="6" />
      <path fill="#057bb9" d="M4 16h40v7H4z" />
      <rect x="9" y="28" width="11" height="5" rx="2" fill="#fff" />
    </g>
    <g v-else-if="name === 'account'" fill="#FFAC19">
      <path d="M20 31l-9 9H4v-8l15-15A14 14 0 1 1 30 29l-5 5z" />
      <circle cx="32" cy="15" r="5" fill="white" />
    </g>
    <g v-else-if="name === 'phone'" fill="#8E75FA">
      <rect x="10" y="3" width="28" height="42" rx="7" />
      <rect x="14" y="9" width="20" height="26" rx="3" fill="white" />
      <path stroke="#c6bdff" stroke-width="3" d="M18 23l9-9m-5 16 8-8" />
      <circle fill="#fff" cx="24" cy="40" r="2" />
    </g>
    <g v-else-if="name === 'insurance'" fill="#55CB36">
      <path d="M24 3Q35 10 42 9V21Q42 35 24 45Q6 35 6 21V9Q14 10 24 3" />
      <path stroke="#fff" stroke-width="5" fill="none" d="M15 23l6 6 12-13" />
    </g>
    <g v-else-if="name === 'document'" fill="#F76B82">
      <rect x="4" y="9" width="40" height="31" rx="7" />
      <circle cx="16" cy="21" r="5" fill="white" />
      <path d="M9 32Q16 21 23 32" fill="white" />
      <path stroke="white" stroke-width="3" d="M28 20h10m-10 7h6" />
    </g>
    <g v-else-if="name === 'note'" fill="#23C6BE">
      <rect x="8" y="4" width="32" height="40" rx="6" />
      <rect x="12" y="7" width="24" height="33" rx="3" fill="white" />
      <path stroke="#23c6be" stroke-width="3" d="M17 16h14m-14 7h14m-14 7h8" />
    </g>
    <g v-else-if="name === 'wallet'" fill="#F79530">
      <path d="M4 16Q4 9 11 9h22q7 0 7 7v23H10q-6 0-6-6z" />
      <rect x="26" y="19" width="19" height="13" rx="4" fill="#ffcf64" />
      <circle cx="32" cy="25" r="2" fill="#fff" />
    </g>
    <g v-else-if="name === 'vps'" fill="#538CF6">
      <rect x="6" y="6" width="36" height="16" rx="4" />
      <rect x="6" y="26" width="36" height="16" rx="4" />
      <path stroke="#fff" stroke-width="4" d="M13 14h1m-1 20h1m10-20h10M24 34h10" />
    </g>
    <g v-else-if="name === '收藏'" fill="#1CB0F6">
      <path d="M24 3l7 13 15 2-11 11 2 15-13-7-13 7 2-15-11-11 15-2z" fill="#ffc12e" />
    </g>
    <g v-else-if="name === '归档'" fill="#FFAC19">
      <rect x="6" y="14" width="36" height="27" rx="5" fill="#9e8bff" />
      <rect x="3" y="7" width="42" height="10" rx="4" fill="#8369ef" />
      <path d="M18 25h12" stroke="#fff" stroke-width="4" />
    </g>
    <g v-else-if="name === '回收站'" fill="#8E75FA">
      <path d="M9 16h30l-3 23Q35 43 31 43H17Q13 43 12 39Z" fill="#ff8378" />
      <path d="M8 10h32M20 5h8" stroke="#ff7168" stroke-width="5" />
      <path stroke="#fff" stroke-width="3" d="M20 23v11m8-11v11" />
    </g>
    <g v-else-if="name === 'file'" fill="#55CB36">
      <path d="M3 12Q3 7 9 7H20L25 13H39Q45 13 45 19V36Q45 41 40 41H8Q3 41 3 36Z" fill="#108fcf" />
      <rect x="10" y="12" width="29" height="17" fill="#fff" rx="3" />
      <rect x="3" y="17" width="42" height="24" rx="5" fill="#27baff" />
    </g>
    <g v-else-if="name === 'paste'" fill="#F76B82">
      <rect x="8" y="5" width="32" height="39" rx="6" fill="#ffb526" />
      <rect x="12" y="11" width="24" height="28" rx="4" fill="#fff" />
      <rect x="16" y="2" width="16" height="11" rx="4" fill="#ff8d00" />
      <path d="M17 22h14M17 29h9" stroke="#ffa63d" stroke-width="3" />
    </g>
  </svg>
</template>
