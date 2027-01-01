<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { AddonFeature } from "./protocol";

const props = defineProps<{
  feature: AddonFeature;
  index: number;
  busy: boolean;
  t: (key: string) => string;
}>();
const emit = defineEmits<{
  (event: "save", key: string, value?: string): void;
}>();
const choices = computed(() =>
  props.feature.type === "boolean" ? [true, false] : props.feature.values ?? []
);
const choice = computed(() =>
  props.feature.explicit === undefined
    ? 0
    : 1 + choices.value.indexOf(props.feature.explicit)
);
const draft = ref("");
watch(
  () => props.feature,
  (feature) => {
    draft.value = String(feature.effective);
  },
  { immediate: true }
);
function label(value: unknown) {
  if (typeof value === "boolean")
    return props.t(value ? "ui.On" : "ui.Off");
  return JSON.stringify(value);
}
function select(event: Event) {
  const el = event.target as HTMLSelectElement;
  const value = choices.value[el.selectedIndex - 1];
  el.selectedIndex = choice.value;
  emit(
    "save",
    props.feature.key,
    value === undefined ? undefined : String(value)
  );
}
</script>

<template>
  <form @submit.prevent="emit('save', feature.key, draft)">
    <div class="row">
      <label :for="'feature-' + index"
        ><code>{{ feature.key }}</code></label
      >
      <select
        v-if="feature.type === 'boolean' || feature.type === 'enum'"
        :id="'feature-' + index"
        :disabled="busy"
        :value="choice"
        @change="select"
      >
        <option :value="0">
          {{ t("ui.Default") }} ({{ label(feature.default) }})
        </option>
        <option v-for="(value, i) in choices" :key="i" :value="i + 1">
          {{ label(value) }}
        </option>
      </select>
      <div v-else class="flex">
        <input
          :id="'feature-' + index"
          v-model="draft"
          :disabled="busy"
          :inputmode="feature.type === 'number' ? 'decimal' : 'text'"
          :required="feature.type === 'number'"
        />
        <button
          :disabled="
            busy ||
            (draft === String(feature.explicit) &&
              feature.explicit !== undefined)
          "
        >
          {{ t("ui.Apply") }}
        </button>
        <button
          type="button"
          :disabled="busy || feature.explicit === undefined"
          @click="emit('save', feature.key)"
        >
          {{ t("ui.Reset") }}
        </button>
      </div>
    </div>
    <small
      >{{ t("ui.Effective") }} {{ label(feature.effective) }} ·
      {{ t("ui.DefaultLabel") }} {{ label(feature.default)
      }}<template v-if="feature.description">
        · {{ feature.description }}</template
      ></small
    >
  </form>
</template>
