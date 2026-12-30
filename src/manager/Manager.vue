<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import type { AddonItem, PanelRequest, PanelState } from "./protocol";
import OptionEditor from "./OptionEditor.vue";
import PackageIcon from "./PackageIcon.vue";
import "./manager.css";

const api = acquireVsCodeApi();
const state = shallowRef<PanelState>({
  lang: navigator.language,
  projects: [],
  busy: true,
});
const zh = computed(() => state.value.lang.startsWith("zh"));
const t = (en: string, cn: string) => (zh.value ? cn : en);
const data = computed(() =>
  state.value.project ? state.value.data : undefined
);
const packages = computed(() => data.value?.packages ?? []);
const byName = computed(
  () => new Map(packages.value.map((item) => [item.name, item]))
);
const active = (item: AddonItem) => item.explicit || item.parents.length > 0;
const enabled = computed(() => packages.value.filter(active));
const direct = computed(
  () => enabled.value.filter((item) => item.explicit).length
);
const missing = computed(
  () => enabled.value.filter((item) => !item.installed).length
);
const canUpdate = (item: AddonItem) =>
  item.installed &&
  item.path === undefined &&
  item.revision !== undefined &&
  item.available !== undefined &&
  item.available > item.revision;
const groups = computed(() => [
  { label: t("All", "全部"), items: packages.value },
  { label: t("Project", "项目"), items: enabled.value },
  {
    label: t("Installed", "已安装"),
    items: packages.value.filter((item) => item.installed),
  },
  { label: t("Updates", "可更新"), items: packages.value.filter(canUpdate) },
]);
const query = ref("");
const filter = ref(0);
const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f\s._:-]/g, "");
const indexed = computed(() =>
  packages.value.map((item) => ({
    item,
    name: normalize(item.name),
    text: [item.description, item.descriptionZh].map((d) => normalize(d ?? "")),
    tags: (item.tags ?? []).map((tag) => [tag, normalize(tag)]),
    apis: (item.apis ?? "")
      .split(" ")
      .filter(Boolean)
      .map((api) => [api, normalize(api)]),
  }))
);
const matches = computed(() => {
  const terms = query.value.trim().split(/\s+/).filter(Boolean);
  const found = new Map<string, string>();
  for (const { item, name, text, tags, apis } of indexed.value) {
    let hint = "";
    if (
      terms.every((term) => {
        const tagOnly = term.startsWith("#");
        const q = normalize(tagOnly ? term.slice(1) : term);
        if (!tagOnly && name.includes(q)) return true;
        const tag = tags.find((pair) => pair[1].includes(q));
        if (tag) {
          hint = "#" + tag[0];
          return true;
        }
        if (tagOnly) return false;
        const api =
          apis.find((pair) => pair[1] === q) ??
          apis.find((pair) => pair[1].includes(q));
        if (api) {
          hint = "API · " + api[0];
          return true;
        }
        return text.some((value) => value.includes(q));
      })
    )
      found.set(item.name, hint);
  }
  return found;
});
const results = computed(() =>
  groups.value[filter.value].items.filter((item) =>
    matches.value.has(item.name)
  )
);
const selected = ref("");
const current = computed(() => byName.value.get(selected.value));
const list = ref<HTMLElement>();
const menu = ref(false);
const button = ref<HTMLButtonElement>();
const copyTo = ref("");
const staged = ref<Record<string, string>>({});
const showAfter = ref(true);
const pending = ref<{ key: string; value?: string }>();
let saving = false;
let picking = false;
const description = computed(
  () => (zh.value && current.value?.descriptionZh) || current.value?.description
);
const canCopy = computed(() => {
  const item = current.value;
  return (
    item &&
    !item.explicit &&
    item.path === undefined &&
    (item.installed || item.available !== undefined)
  );
});
const beforeInstall = computed(() => current.value && !active(current.value));
const features = computed(() =>
  (current.value?.features ?? []).map((feature) => {
    const edit = pending.value?.key === feature.key ? pending.value : undefined;
    if (edit && edit.value === undefined)
      return { ...feature, explicit: undefined };
    const raw = edit ? edit.value : staged.value[feature.key];
    if (raw === undefined) return feature;
    const value =
      feature.type === "boolean"
        ? raw === "true"
        : feature.type === "number"
        ? Number(raw)
        : feature.values?.find((v) => String(v) === raw) ?? raw;
    return { ...feature, explicit: value };
  })
);
const preview = computed(() => {
  const item = current.value;
  const cfg = { ...data.value?.config };
  if (!item?.afterToggle || !showAfter.value) return cfg;
  if (!pending.value) {
    if (item.afterToggle.length) cfg["workspace.addons"] = item.afterToggle;
    else delete cfg["workspace.addons"];
  }
  if (pending.value || copyTo.value || Object.keys(staged.value).length) {
    const options = {
      ...(cfg["workspace.addonOptions"] as Record<
        string,
        Record<string, unknown>
      >),
    };
    const choice = { ...options[item.name] };
    if (copyTo.value && !pending.value) choice.path = copyTo.value;
    if (pending.value || Object.keys(staged.value).length) {
      const values = { ...(choice.features as Record<string, unknown>) };
      for (const f of features.value) {
        if (pending.value?.key !== f.key && staged.value[f.key] === undefined)
          continue;
        if (f.explicit !== undefined) values[f.key] = f.explicit;
        else if (f.resetToNull) values[f.key] = null;
        else delete values[f.key];
      }
      choice.features = values;
    }
    options[item.name] = choice;
    cfg["workspace.addonOptions"] = options;
  }
  return cfg;
});
function reveal() {
  const row = list.value?.querySelector<HTMLElement>("[aria-current=true]");
  if (!row || !list.value) return;
  const box = list.value.getBoundingClientRect(),
    rect = row.getBoundingClientRect();
  if (rect.top < box.top) list.value.scrollTop += rect.top - box.top;
  else if (rect.bottom > box.bottom)
    list.value.scrollTop += rect.bottom - box.bottom;
}
watch([selected, () => state.value.project], () => {
  menu.value = false;
  staged.value = {};
  pending.value = undefined;
  copyTo.value = "";
  showAfter.value = true;
  void nextTick(reveal);
});
watch([query, filter], () => {
  if (list.value) list.value.scrollTop = 0;
  void nextTick(reveal);
});
function closeMenu(event: FocusEvent) {
  if (
    !(event.currentTarget as HTMLElement).contains(
      event.relatedTarget as Node | null
    )
  )
    menu.value = false;
}
function chooseDirectory() {
  menu.value = false;
  picking = true;
  run("chooseDirectory", selected.value);
}
function toggle() {
  menu.value = false;
  const project = state.value.project,
    item = current.value;
  if (!project || !item) return;
  if (item.explicit) return run("uninstall", item.name);
  post({
    action: "install",
    project,
    name: item.name,
    ...(copyTo.value ? { projectCopy: true } : {}),
    ...(Object.keys(staged.value).length
      ? { options: { ...staged.value } }
      : {}),
  });
}
const heading = ref<HTMLHeadingElement>();
watch(results, (list) => {
  if (!list.some((item) => item.name === selected.value))
    selected.value = list[0]?.name ?? "";
});
function jump(name: string) {
  if (!results.value.some((item) => item.name === name)) {
    query.value = "";
    filter.value = 0;
  }
  selected.value = name;
  void nextTick(() => heading.value?.focus());
}
function receive(event: MessageEvent<PanelState>) {
  if (event.data.project !== state.value.project) {
    query.value = "";
    filter.value = 0;
  }
  const previous = current.value;
  state.value = event.data;
  if (!event.data.busy) {
    if (saving) {
      saving = false;
      if (!event.data.error) {
        pending.value = undefined;
        showAfter.value = false;
      }
    }
    if (picking) {
      picking = false;
      if (event.data.destination?.name === selected.value) {
        copyTo.value = event.data.destination.path;
        showAfter.value = true;
      }
    }
    if (
      previous &&
      current.value?.name === previous.name &&
      previous.explicit !== current.value.explicit
    ) {
      staged.value = {};
      copyTo.value = "";
      showAfter.value = false;
    }
    if (!event.data.destination) copyTo.value = "";
  }
}
onMounted(() => {
  window.addEventListener("message", receive);
  window.addEventListener("resize", reveal);
  api.postMessage({ action: "ready" });
});
onBeforeUnmount(() => {
  window.removeEventListener("message", receive);
  window.removeEventListener("resize", reveal);
});
function post(request: PanelRequest) {
  if (!state.value.busy) api.postMessage(request);
}
function selectProject(event: Event) {
  const select = event.target as HTMLSelectElement;
  post({ action: "select", project: select.value });
  select.value = state.value.project ?? "";
}
function run(
  action:
    | "install"
    | "uninstall"
    | "refresh"
    | "update"
    | "openConfig"
    | "chooseDirectory",
  name?: string
) {
  const project = state.value.project;
  if (project)
    post(name === undefined ? { action, project } : { action, project, name });
}
function setOption(key: string, value?: string) {
  if (beforeInstall.value) {
    if (value === undefined) delete staged.value[key];
    else staged.value[key] = value;
    showAfter.value = true;
    return;
  }
  if (current.value?.afterToggle) {
    const old = current.value.features.find((f) => f.key === key)?.explicit;
    pending.value =
      (old === undefined ? undefined : String(old)) === value
        ? undefined
        : { key, value };
    showAfter.value = true;
    return;
  }
  sendOption(key, value);
}
function sendOption(key: string, value?: string) {
  saving = true;
  const project = state.value.project;
  if (project && current.value)
    post({
      action: "option",
      project,
      name: current.value.name,
      key,
      ...(value === undefined ? { reset: true } : { value }),
    });
}
function status(item: AddonItem) {
  if (active(item) && !item.installed) return t("Missing", "待补装");
  if (item.error) return t("Error", "异常");
  if (!active(item)) return "";
  return item.explicit ? t("Enabled", "已启用") : t("Dependency", "依赖");
}
function summary(item: AddonItem) {
  const source =
    item.path !== undefined
      ? t("Local path", "自管路径")
      : item.installed
      ? t("Shared", "本机共享")
      : t("Catalog", "目录");
  const revision = item.revision ?? item.available;
  const update =
    item.available !== undefined &&
    revision !== undefined &&
    item.available > revision;
  return [
    source,
    revision === undefined
      ? ""
      : "r" + revision + (update ? " → r" + item.available : ""),
    item.size === undefined ? "" : (item.size / 1024).toFixed(1) + " KiB",
  ]
    .filter(Boolean)
    .join(" · ");
}
function toggleLabel(item: AddonItem) {
  if (item.explicit) return t("Disable", "停用");
  if (copyTo.value)
    return t("Install in project and enable", "安装到项目并启用");
  if (active(item)) return t("Enable explicitly", "显式启用");
  return item.installed || item.path !== undefined
    ? t("Enable in project", "在项目中启用")
    : t("Install and enable", "安装并启用");
}
const relations = computed(() => [
  {
    title: t("Direct dependencies", "直接依赖"),
    names: current.value?.dependencies ?? [],
  },
  {
    title: t("Required by", "依赖此包的声明包"),
    names: current.value?.parents ?? [],
  },
]);
</script>

<template>
  <main :lang="state.lang">
    <header class="row">
      <label class="flex"
        >{{ t("Project", "当前项目") }}
        <select
          :value="state.project ?? ''"
          :title="state.project"
          :disabled="state.busy || !state.projects.length"
          @change="selectProject"
        >
          <option disabled value="">
            {{ t("Select a project", "请选择项目") }}
          </option>
          <option
            v-for="p in state.projects"
            :key="p.dir"
            :value="p.dir"
            :title="p.dir"
          >
            {{ p.label }}
          </option>
        </select>
      </label>
      <div v-if="state.project" class="flex">
        <button :disabled="state.busy" @click="run('refresh')">
          <span aria-hidden="true">↻</span>
          {{ t("Refresh catalog", "刷新目录") }}
        </button>
        <button
          v-if="data"
          class="primary"
          :disabled="state.busy || !missing"
          @click="run('install')"
        >
          {{
            missing
              ? t("Install missing", "补齐缺包") + " (" + missing + ")"
              : t("All installed", "已全部就绪")
          }}
        </button>
      </div>
    </header>
    <div v-if="state.error" role="alert" class="row error">
      <span>{{ state.error }}</span>
      <button :disabled="state.busy" @click="post({ action: 'reload' })">
        {{ t("Retry", "重试") }}
      </button>
    </div>
    <div v-for="(warning, i) in data?.warnings" :key="i" class="warning">
      {{ warning }}
    </div>
    <div v-if="data" class="layout" :aria-busy="state.busy">
      <aside :aria-label="t('Packages', '声明包')">
        <div class="search">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="10" cy="10" r="7" />
            <path d="m15 15 6 6" />
          </svg>
          <input
            v-model="query"
            :disabled="state.busy"
            type="search"
            :placeholder="
              t('Name, description, API or tag', '搜索包名、描述、API 或标签')
            "
            :aria-label="t('Search packages', '搜索声明包')"
          />
        </div>
        <div class="filters">
          <button
            v-for="(group, index) in groups"
            :key="index"
            :aria-pressed="filter === index"
            :disabled="state.busy"
            @click="filter = index"
          >
            {{ group.label }} {{ group.items.length }}
          </button>
        </div>
        <div ref="list" class="package-list">
          <button
            v-for="item in results"
            :key="item.name"
            class="package"
            :aria-current="selected === item.name"
            :disabled="state.busy"
            @click="selected = item.name"
          >
            <PackageIcon :item="item" />
            <span class="content"
              ><strong>{{ item.name }}</strong>
              <small>{{
                matches.get(item.name) ||
                (item.parents.length
                  ? t("Required by ", "由以下包引用 · ") +
                    item.parents.join(", ")
                  : summary(item))
              }}</small>
            </span>
            <span class="flags">
              <small v-if="canUpdate(item)" class="upgrade">{{
                t("Update", "可更新")
              }}</small>
              <small v-if="item.features.length">{{
                t("Options", "有选项")
              }}</small>
              <small :class="item.error || !item.installed ? 'warn' : 'good'">{{
                status(item)
              }}</small>
            </span>
          </button>
          <div v-if="!results.length" class="empty">
            {{
              packages.length
                ? t("No matching packages", "没有匹配的声明包")
                : t("Catalog is empty", "目录为空")
            }}
          </div>
        </div>
        <div class="count" aria-live="polite">
          {{ results.length }} / {{ packages.length }}
        </div>
      </aside>
      <article>
        <template v-if="current">
          <div class="flex heading">
            <PackageIcon :item="current" />
            <div class="content">
              <h2 ref="heading" tabindex="-1">{{ current.name }}</h2>
              <small>{{ summary(current) }}</small>
            </div>
          </div>
          <p v-if="current.path">
            <code>{{ current.path }}</code>
          </p>
          <p v-if="description">{{ description }}</p>
          <div class="flex" v-if="current.tags?.length">
            <button
              v-for="tag in current.tags"
              :key="tag"
              class="tag"
              :disabled="state.busy"
              @click="
                filter = 0;
                query = '#' + tag;
              "
            >
              #{{ tag }}
            </button>
          </div>
          <p
            v-if="
              !current.installed &&
              !current.error &&
              current.available === undefined
            "
            class="warn"
          >
            {{
              t(
                "No compatible revision in this catalog. Try refreshing it.",
                "当前目录没有兼容修订，可以尝试刷新目录。"
              )
            }}
          </p>
          <p v-if="current.error" class="error">{{ current.error }}</p>
          <div v-if="!pending" class="flex actions">
            <div
              class="install"
              :class="{ split: canCopy }"
              @keydown.esc="
                menu = false;
                button?.focus();
              "
              @focusout="closeMenu"
            >
              <button
                :class="{ primary: !current.explicit }"
                :disabled="
                  state.busy ||
                  (!current.explicit &&
                    !current.installed &&
                    current.available === undefined)
                "
                @click="toggle"
              >
                {{ toggleLabel(current) }}
              </button>
              <button
                v-if="canCopy"
                ref="button"
                class="primary dropdown"
                :aria-expanded="menu"
                :disabled="state.busy"
                :aria-label="t('Installation location', '选择安装位置')"
                @click="menu = !menu"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m4 6 4 4 4-4" />
                </svg>
              </button>
              <div class="locations" v-if="menu && canCopy">
                <button
                  :disabled="state.busy"
                  @click="
                    copyTo = '';
                    menu = false;
                    showAfter = true;
                  "
                >
                  {{ t("Shared on this machine", "本机共享") }}
                </button>
                <button :disabled="state.busy" @click="chooseDirectory">
                  {{ t("Install in project…", "安装到项目…") }}
                </button>
              </div>
            </div>
            <button
              v-if="current.installed && current.path === undefined"
              :disabled="state.busy"
              @click="run('update', current.name)"
            >
              {{
                canUpdate(current)
                  ? t("Update to r", "更新到 r") + current.available
                  : t("Check and update", "检查并更新")
              }}
            </button>
            <small v-if="!active(current)">{{
              t("Disabled in this project", "当前项目未启用")
            }}</small>
            <span v-else-if="!current.installed" class="warn">{{
              t("Missing in this project", "此项目缺少副本")
            }}</span>
            <span v-else class="good">{{
              current.explicit
                ? t("Enabled in this project", "已在当前项目启用")
                : t("Enabled as dependency", "随依赖启用")
            }}</span>
          </div>
          <p v-if="copyTo">
            {{
              t(
                "Install in the package subfolder",
                "将安装到以包名命名的子目录"
              )
            }}
            <code>{{ copyTo }}</code> ·
            {{
              t(
                "Managed by the project. Dependencies keep their own locations.",
                "由项目维护，依赖沿用各自的安装位置。"
              )
            }}
          </p>
          <p v-if="current.explicit && current.parents.length">
            {{
              t(
                "Disabling keeps this package loaded as a dependency.",
                "停用后仍会作为依赖加载。"
              )
            }}
          </p>
          <template v-for="relation in relations" :key="relation.title">
            <section v-if="relation.names.length">
              <h3>{{ relation.title }}</h3>
              <div v-for="name in relation.names" :key="name" class="row">
                <button
                  class="link"
                  :disabled="state.busy || !byName.has(name)"
                  @click="jump(name)"
                >
                  {{ name }} <span aria-hidden="true">›</span>
                </button>
                <small>{{
                  byName.has(name)
                    ? status(byName.get(name)!) || t("Not enabled", "未启用")
                    : t("Unavailable", "不可用")
                }}</small>
              </div>
            </section>
          </template>
          <section
            v-if="features.length && (current.installed || beforeInstall)"
          >
            <h3>{{ t("Project options", "项目选项") }}</h3>
            <small v-if="beforeInstall">{{
              t("Applied when you enable this package.", "启用时一并保存选项。")
            }}</small>
            <OptionEditor
              v-for="(feature, index) in features"
              :key="JSON.stringify([state.project, current.name, feature.key])"
              :index="index"
              :feature="feature"
              :busy="state.busy || (!!pending && pending.key !== feature.key)"
              :zh="zh"
              @save="setOption"
            />
            <div class="flex actions" v-if="pending">
              <button
                class="primary save-option"
                :disabled="state.busy"
                @click="sendOption(pending.key, pending.value)"
              >
                {{ t("Save option", "保存选项") }}
              </button>
              <button
                :disabled="state.busy"
                @click="
                  pending = undefined;
                  showAfter = false;
                "
              >
                {{ t("Cancel", "取消") }}
              </button>
            </div>
          </section>
        </template>
        <section class="config">
          <div class="row">
            <h3>{{ data.path || t("Project configuration", "项目配置") }}</h3>
            <button
              v-if="data.hasConfig"
              class="link"
              :disabled="state.busy"
              @click="run('openConfig')"
            >
              {{ t("Open configuration", "打开配置") }}
            </button>
          </div>
          <div class="flex preview" v-if="current?.afterToggle">
            <button
              :disabled="state.busy"
              :aria-pressed="!showAfter"
              @click="showAfter = false"
            >
              {{ t("Current", "当前") }}
            </button>
            <button
              :disabled="state.busy"
              :aria-pressed="showAfter"
              @click="showAfter = true"
            >
              {{
                pending
                  ? t("After saving", "保存后")
                  : current.explicit
                  ? t("After disabling", "停用后")
                  : t("After enabling", "启用后")
              }}
            </button>
          </div>
          <pre>{{ JSON.stringify(preview, null, 2) }}</pre>
        </section>
      </article>
    </div>
    <div v-else-if="!state.busy && !state.error" class="empty">
      {{
        !state.projects.length
          ? t("No projects found", "未找到项目")
          : !state.project
          ? t(
              "Select a project to manage its packages.",
              "请选择要管理声明包的项目。"
            )
          : t("No package data", "没有声明包数据")
      }}
      <button :disabled="state.busy" @click="post({ action: 'reload' })">
        {{ t("Reload", "重新加载") }}
      </button>
    </div>
    <footer role="status">
      <span v-if="state.busy">{{ t("Working…", "正在处理…") }}</span>
      <span v-else-if="state.notice">{{ state.notice }}</span>
      <span v-else-if="data"
        >{{ direct }} {{ t("explicit", "个显式启用") }} ·
        {{ enabled.length - direct }} {{ t("dependencies", "个依赖") }} ·
        {{ missing }} {{ t("missing", "个待补装") }}</span
      >
    </footer>
  </main>
</template>
