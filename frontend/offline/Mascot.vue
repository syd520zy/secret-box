<script setup lang="ts">
defineProps<{ pose: 'home' | 'check' | 'jump' }>()
</script>
<template>
  <svg
    aria-hidden="true"
    class="mascot"
    viewBox="0 0 150 150"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <ellipse cx="75" cy="137" rx="51" ry="6" fill="#d8f1ff" />
    <g
      :transform="
        pose === 'check'
          ? 'rotate(-6 75 76)'
          : pose === 'jump'
            ? 'translate(0 -7) rotate(3 75 76)'
            : 'rotate(3 75 76)'
      "
    >
      <path stroke="#148ecb" stroke-width="15" d="M47 116l-8 9m63-9 8 9" />
      <path
        fill="#ffc429"
        stroke="#ed9604"
        stroke-width="4"
        d="M65 30v-9q12-19 24 0v9l-7 1v-9a5 5 0 0 0-10 0v9z"
      />
      <path
        fill="#0b95d8"
        d="M16 87Q6 66 26 51Q31 27 55 30Q75 16 97 30Q121 28 125 51Q144 64 135 87L125 113Q120 126 99 126H51Q31 126 25 113Z"
      />
      <path
        fill="#25b8fa"
        d="M16 79Q6 61 26 48Q32 24 55 27Q75 13 97 27Q121 25 125 48Q144 61 135 79L124 105Q119 118 99 118H51Q31 118 26 105Z"
      />
      <path d="M33 47q5-13 20-13M64 30q10-6 20-2" stroke="#8adaff" stroke-width="6" />
      <path d="M26 49Q74 34 125 49" stroke="#0c96d7" stroke-width="6" />
      <path d="M28 49Q74 34 124 49" stroke="#e3f8ff" stroke-width="3" stroke-dasharray="2 6" />
      <rect
        x="105"
        y="42"
        width="11"
        height="20"
        rx="5"
        fill="#ffc737"
        stroke="#ec9908"
        stroke-width="2"
        transform="rotate(-24 111 49)"
      />
      <ellipse cx="40" cy="88" rx="9" ry="5" fill="#ff9e95" />
      <ellipse cx="110" cy="88" rx="9" ry="5" fill="#ff9e95" />
      <g v-if="pose === 'jump'">
        <path d="M43 76q9-15 18 0m28 0q9-15 18 0" stroke="#173a62" stroke-width="6" />
      </g>
      <g v-else>
        <ellipse fill="white" cx="54" cy="72" rx="14" ry="16" />
        <ellipse cx="55" cy="74" rx="7" ry="10" fill="#203a59" />
        <circle cx="58" cy="69" r="3" fill="white" />
        <ellipse fill="white" cx="96" cy="72" rx="14" ry="16" />
        <ellipse cx="97" cy="74" rx="7" ry="10" fill="#203a59" />
        <circle cx="100" cy="69" r="3" fill="white" />
      </g>
      <g v-if="pose === 'check'">
        <g stroke="#303e59" stroke-width="4">
          <circle cx="54" cy="72" r="18" />
          <circle cx="96" cy="72" r="18" />
          <path d="M72 70h6" />
        </g>
      </g>
      <path d="M67 84q8 4 16 0q-7 19-16 0" stroke="#183b59" stroke-width="3" fill="#ff798d" />
      <g v-if="pose === 'jump'"><path d="M21 89L9 69m119 18 13-24" stroke="#1bb2f0" stroke-width="16" /></g>
      <g v-else>
        <path fill="#f6a416" d="M47 123V97H70L75 102H104V123Z" />
        <rect x="51" y="100" width="48" height="19" rx="3" fill="white" />
        <rect x="46" y="105" width="59" height="20" rx="4" fill="#ffca36" />
        <path d="M28 96l16 13m78-13-16 13" stroke="#138fc9" stroke-width="17" />
        <path d="M28 94l16 11m78-11-16 11" stroke="#38c1fd" stroke-width="15" />
      </g>
    </g>
    <g v-if="pose === 'jump'">
      <path
        d="M11 15l4 10 10 4-10 4-4 11-4-11-8-4 8-4Zm123 1 4 9 10 4-10 4-4 10-4-10-10-4 10-4Z"
        fill="#ffc427"
      />
      <path d="M10 103l7 5m118-4 7-6" stroke="#68cc32" stroke-width="5" />
    </g>
  </svg>
</template>
