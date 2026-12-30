<script setup lang="ts">
import type { AddonItem } from "./protocol";
defineProps<{ item: AddonItem }>();
</script>

<template>
  <span class="icon" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <path v-if="item.path" d="M2 6V4h7l3 3h9v12H2zM2 10h19" />
      <path
        v-else-if="item.dependencies.length"
        d="M3 7 12 3l9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"
      />
      <path
        v-else
        d="M3 6.5 12 2l9 4.5v11L12 22l-9-4.5zM3 6.5 12 11l9-4.5M12 11v11M7.5 4.3l9 4.4"
      />
    </svg>
  </span>
</template>
