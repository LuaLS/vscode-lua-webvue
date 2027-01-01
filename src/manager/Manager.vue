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
const t = (key: string) => state.value.messages?.[key] ?? "";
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
  { label: t("ui.All"), items: packages.value },
  { label: t("ui.Project"), items: enabled.value },
  {
    label: t("ui.Installed"),
    items: packages.value.filter((item) => item.installed),
  },
  { label: t("ui.Updates"), items: packages.value.filter(canUpdate) },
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
  if (active(item) && !item.installed) return t("ui.Missing");
  if (item.error) return t("ui.Error");
  if (!active(item)) return "";
  return item.explicit ? t("ui.Enabled") : t("ui.Dependency");
}
function summary(item: AddonItem) {
  const source =
    item.path !== undefined
      ? t("ui.LocalPath")
      : item.installed
      ? t("ui.Shared")
      : t("ui.Catalog");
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
  if (item.explicit) return t("ui.Disable");
  if (copyTo.value)
    return t("ui.InstallInProjectAndEnable");
  if (active(item)) return t("ui.EnableExplicitly");
  return item.installed || item.path !== undefined
    ? t("ui.EnableInProject")
    : t("ui.InstallAndEnable");
}
const relations = computed(() => [
  {
    title: t("ui.DirectDependencies"),
    names: current.value?.dependencies ?? [],
  },
  {
    title: t("ui.RequiredBy"),
    names: current.value?.parents ?? [],
  },
]);
</script>

<template>
  <main :lang="state.lang">
    <header class="row">
      <label class="flex"
        >{{ t("ui.ProjectLabel") }}
        <select
          :value="state.project ?? ''"
          :title="state.project"
          :disabled="state.busy || !state.projects.length"
          @change="selectProject"
        >
          <option disabled value="">
            {{ t("ui.SelectAProject") }}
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
          {{ t("ui.RefreshCatalog") }}
        </button>
        <button
          v-if="data"
          class="primary"
          :disabled="state.busy || !missing"
          @click="run('install')"
        >
          {{
            missing
              ? t("ui.InstallMissing") + " (" + missing + ")"
              : t("ui.AllInstalled")
          }}
        </button>
      </div>
    </header>
    <div v-if="state.error" role="alert" class="row error">
      <span>{{ state.error }}</span>
      <button :disabled="state.busy" @click="post({ action: 'reload' })">
        {{ t("ui.Retry") }}
      </button>
    </div>
    <div v-for="(warning, i) in data?.warnings" :key="i" class="warning">
      {{ warning }}
    </div>
    <div v-if="data" class="layout" :aria-busy="state.busy">
      <aside :aria-label="t('ui.Packages')">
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
              t('ui.NameDescriptionApiOrTag')
            "
            :aria-label="t('ui.SearchPackages')"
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
                  ? t("ui.RequiredByLabel") +
                    item.parents.join(", ")
                  : summary(item))
              }}</small>
            </span>
            <span class="flags">
              <small v-if="canUpdate(item)" class="upgrade">{{
                t("ui.Update")
              }}</small>
              <small v-if="item.features.length">{{
                t("ui.Options")
              }}</small>
              <small :class="item.error || !item.installed ? 'warn' : 'good'">{{
                status(item)
              }}</small>
            </span>
          </button>
          <div v-if="!results.length" class="empty">
            {{
              packages.length
                ? t("ui.NoMatchingPackages")
                : t("ui.CatalogIsEmpty")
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
              t("ui.NoCompatibleRevisionInThisCatalogTryRefreshi")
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
                :aria-label="t('ui.InstallationLocation')"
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
                  {{ t("ui.SharedOnThisMachine") }}
                </button>
                <button :disabled="state.busy" @click="chooseDirectory">
                  {{ t("ui.InstallInProject") }}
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
                  ? t("ui.UpdateToR") + current.available
                  : t("ui.CheckAndUpdate")
              }}
            </button>
            <small v-if="!active(current)">{{
              t("ui.DisabledInThisProject")
            }}</small>
            <span v-else-if="!current.installed" class="warn">{{
              t("ui.MissingInThisProject")
            }}</span>
            <span v-else class="good">{{
              current.explicit
                ? t("ui.EnabledInThisProject")
                : t("ui.EnabledAsDependency")
            }}</span>
          </div>
          <p v-if="copyTo">
            {{
              t("ui.InstallInThePackageSubfolder")
            }}
            <code>{{ copyTo }}</code> ·
            {{
              t("ui.ManagedByTheProjectDependenciesKeepTheirOwnL")
            }}
          </p>
          <p v-if="current.explicit && current.parents.length">
            {{
              t("ui.DisablingKeepsThisPackageLoadedAsADependency")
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
                    ? status(byName.get(name)!) || t("ui.NotEnabled")
                    : t("ui.Unavailable")
                }}</small>
              </div>
            </section>
          </template>
          <section
            v-if="features.length && (current.installed || beforeInstall)"
          >
            <h3>{{ t("ui.ProjectOptions") }}</h3>
            <small v-if="beforeInstall">{{
              t("ui.AppliedWhenYouEnableThisPackage")
            }}</small>
            <OptionEditor
              v-for="(feature, index) in features"
              :key="JSON.stringify([state.project, current.name, feature.key])"
              :index="index"
              :feature="feature"
              :busy="state.busy || (!!pending && pending.key !== feature.key)"
              :t="t"
              @save="setOption"
            />
            <div class="flex actions" v-if="pending">
              <button
                class="primary save-option"
                :disabled="state.busy"
                @click="sendOption(pending.key, pending.value)"
              >
                {{ t("ui.SaveOption") }}
              </button>
              <button
                :disabled="state.busy"
                @click="
                  pending = undefined;
                  showAfter = false;
                "
              >
                {{ t("ui.Cancel") }}
              </button>
            </div>
          </section>
        </template>
        <section class="config">
          <div class="row">
            <h3>{{ data.path || t("ui.ProjectConfiguration") }}</h3>
            <button
              v-if="data.hasConfig"
              class="link"
              :disabled="state.busy"
              @click="run('openConfig')"
            >
              {{ t("ui.OpenConfiguration") }}
            </button>
          </div>
          <div class="flex preview" v-if="current?.afterToggle">
            <button
              :disabled="state.busy"
              :aria-pressed="!showAfter"
              @click="showAfter = false"
            >
              {{ t("ui.Current") }}
            </button>
            <button
              :disabled="state.busy"
              :aria-pressed="showAfter"
              @click="showAfter = true"
            >
              {{
                pending
                  ? t("ui.AfterSaving")
                  : current.explicit
                  ? t("ui.AfterDisabling")
                  : t("ui.AfterEnabling")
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
          ? t("ui.NoProjectsFound")
          : !state.project
          ? t("ui.SelectAProjectToManageItsPackages")
          : t("ui.NoPackageData")
      }}
      <button :disabled="state.busy" @click="post({ action: 'reload' })">
        {{ t("ui.Reload") }}
      </button>
    </div>
    <footer role="status">
      <span v-if="state.busy">{{ t("ui.Working") }}</span>
      <span v-else-if="state.notice">{{ state.notice }}</span>
      <span v-else-if="data"
        >{{ direct }} {{ t("ui.Explicit") }} ·
        {{ enabled.length - direct }} {{ t("ui.Dependencies") }} ·
        {{ missing }} {{ t("ui.MissingLabel") }}</span
      >
    </footer>
  </main>
</template>
