import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import Manager from "./Manager.vue";
import type { AddonItem, PanelState } from "./protocol";

const postMessage = vi.fn();
const project = "C:/client";
const item: AddonItem = {
  name: "lib",
  explicit: true,
  installed: true,
  revision: 2,
  parents: [],
  dependencies: ["sub"],
  features: [],
};
const initial: PanelState = {
  lang: "zh-CN",
  projects: [{ dir: project, label: "Client" }],
  project,
  busy: false,
  data: {
    format: 1,
    projects: [project],
    warnings: [],
    packages: [
      item,
      ...Array.from({ length: 8 }, (_, i) => ({
        ...item,
        name: "lib" + i,
        explicit: false,
      })),
      {
        ...item,
        name: "sub",
        parents: ["lib"],
        dependencies: [],
        explicit: false,
        installed: false,
      },
    ],
  },
};
const mountManager = () => mount(Manager);
let wrapper: ReturnType<typeof mountManager>;
async function receive(state = initial) {
  const messages = {
    "ui.Disable": "Disable",
    "ui.UpdateToR": "更新到 r",
    "ui.InstallInThePackageSubfolder": "安装到包名子目录",
  };
  window.dispatchEvent(new MessageEvent("message", { data: { messages, ...state } }));
  await nextTick();
}
beforeEach(async () => {
  postMessage.mockClear();
  vi.stubGlobal("acquireVsCodeApi", () => ({ postMessage }));
  wrapper = mountManager();
  await receive();
});
afterEach(() => {
  wrapper.unmount();
  Reflect.deleteProperty(globalThis, "acquireVsCodeApi");
});

it("navigates between dependents in the continuous list and search results", async () => {
  expect(postMessage).toHaveBeenCalledWith({ action: "ready" });
  expect(wrapper.findAll(".package")).toHaveLength(10);
  expect(wrapper.find(".pagination").exists()).toBe(false);
  await wrapper.get("input").setValue("SUB");
  expect(wrapper.get("h2").text()).toBe("sub");
  await wrapper.get("section .link").trigger("click");
  expect(wrapper.get("h2").text()).toBe("lib");
  await wrapper.get("section .link").trigger("click");
  expect(wrapper.get(".package[aria-current=true]").text()).toContain("sub");
  await wrapper.findAll(".filters button")[1].trigger("click");
  expect(wrapper.findAll(".package")).toHaveLength(2);
  await wrapper.get("header .primary").trigger("click");
  expect(postMessage).toHaveBeenLastCalledWith({ action: "install", project });
});

it("waits for host confirmation and never interprets markup", async () => {
  const name = "<img src=x>";
  await receive({
    ...initial,
    lang: "en",
    data: {
      ...initial.data!,
      packages: [{ ...item, name, path: "C:/lib" }],
      config: { name },
    },
  });
  expect(wrapper.find("img").exists()).toBe(false);
  expect(wrapper.get("pre").text()).toContain(name);
  expect(wrapper.findAll(".actions button")).toHaveLength(1);
  await wrapper.get(".actions button").trigger("click");
  expect(postMessage).toHaveBeenLastCalledWith({
    action: "uninstall",
    project,
    name,
  });
  expect(wrapper.get(".actions button").text()).toBe("Disable");
  await receive({ ...initial, busy: true });
  expect(
    wrapper.find("button:enabled,select:enabled,input:enabled").exists()
  ).toBe(false);
});

it("sends literal values and distinguishes defaults from explicit choices", async () => {
  await receive({
    ...initial,
    data: {
      ...initial.data!,
      packages: [
        {
          ...item,
          features: [
            {
              key: "flag",
              type: "boolean",
              default: true,
              effective: false,
              explicit: false,
            },
            {
              key: "mode",
              type: "enum",
              default: "default",
              effective: "default",
              values: ["default", ""],
            },
            { key: "text", type: "string", default: "", effective: "" },
            { key: "limit", type: "number", default: 0, effective: 0 },
          ],
        },
      ],
    },
  });
  const base = { action: "option", project, name: "lib" };
  await wrapper.get("#feature-0").setValue("0");
  expect(postMessage).toHaveBeenLastCalledWith({
    ...base,
    key: "flag",
    reset: true,
  });
  expect((wrapper.get("#feature-0").element as HTMLSelectElement).value).toBe(
    "2"
  );
  await wrapper.get("#feature-1").setValue("2");
  expect(postMessage).toHaveBeenLastCalledWith({
    ...base,
    key: "mode",
    value: "",
  });
  await wrapper.get("#feature-2").setValue(" abc ");
  await wrapper.findAll("form")[2].trigger("submit");
  expect(postMessage).toHaveBeenLastCalledWith({
    ...base,
    key: "text",
    value: " abc ",
  });
  await wrapper.get("#feature-3").setValue("1.20");
  await wrapper.findAll("form")[3].trigger("submit");
  expect(postMessage).toHaveBeenLastCalledWith({
    ...base,
    key: "limit",
    value: "1.20",
  });
});

it("supports project selection and retries", async () => {
  await receive({ ...initial, project: undefined, data: undefined });
  await wrapper.get("header select").setValue(project);
  expect(postMessage).toHaveBeenLastCalledWith({ action: "select", project });
  expect(wrapper.find("article").exists()).toBe(false);
  await receive({ ...initial, error: "failure", data: undefined });
  await wrapper.get("[role=alert] button").trigger("click");
  expect(postMessage).toHaveBeenLastCalledWith({ action: "reload" });
});

it("keeps the selected package in view on narrow screens", async () => {
  const width = window.innerWidth;
  await wrapper.findAll(".package")[6].trigger("click");
  try {
    window.innerWidth = 540;
    window.dispatchEvent(new Event("resize"));
    await nextTick();
    expect(wrapper.findAll(".package")).toHaveLength(10);
    expect(wrapper.get(".package[aria-current=true]").text()).toContain("lib5");
    await wrapper.findAll(".package")[0].trigger("click");
    expect(wrapper.get("h2").text()).toBe("lib");
  } finally {
    window.innerWidth = width;
    window.dispatchEvent(new Event("resize"));
  }
});

it("searches descriptions, tags and API names and filters compatible updates", async () => {
  await receive({
    ...initial,
    data: {
      ...initial.data!,
      packages: [
        {
          ...item,
          available: 3,
          descriptionZh: "目录遍历",
          tags: ["文件系统"],
          apis: "lfs.dir lfs.attributes",
        },
        { ...item, name: "other", available: 4, path: "./own" },
      ],
    },
  });
  for (const q of ["目录", "#文件系统", "LFS.attr"]) {
    await wrapper.get("input").setValue(q);
    expect(wrapper.findAll(".package")).toHaveLength(1);
  }
  expect(wrapper.get(".package").text()).toContain("lfs.attributes");
  await wrapper.get("input").setValue("");
  await wrapper.findAll(".filters button")[3].trigger("click");
  expect(wrapper.findAll(".package")).toHaveLength(1);
  expect(wrapper.get(".actions").text()).toContain("更新到 r3");
});

it("previews the chosen project destination and explicit false without writing", async () => {
  const pkg = {
    ...item,
    explicit: false,
    installed: false,
    available: 1,
    afterToggle: ["lib"],
    features: [
      {
        key: "globals",
        type: "boolean" as const,
        default: true,
        effective: true,
      },
    ],
  };
  const data = { ...initial.data!, packages: [pkg], config: {} };
  await receive({ ...initial, data });
  await wrapper.get(".dropdown").trigger("click");
  await wrapper.findAll(".locations button")[1].trigger("click");
  expect(postMessage).toHaveBeenLastCalledWith({
    action: "chooseDirectory",
    project,
    name: "lib",
  });
  await receive({
    ...initial,
    data,
    destination: { name: "lib", path: "./libs/lib" },
  });
  expect(wrapper.get("article").text()).toContain("子目录");
  expect(wrapper.get("article code").text()).toBe("./libs/lib");
  await wrapper.get("#feature-0").setValue("2");
  expect(JSON.parse(wrapper.get("pre").text())).toEqual({
    "workspace.addons": ["lib"],
    "workspace.addonOptions": {
      lib: { path: "./libs/lib", features: { globals: false } },
    },
  });
  await wrapper.get(".preview button").trigger("click");
  expect(wrapper.get("pre").text()).toBe("{}");
  await wrapper.get(".actions button").trigger("click");
  expect(postMessage).toHaveBeenLastCalledWith({
    action: "install",
    project,
    name: "lib",
    projectCopy: true,
    options: { globals: "false" },
  });
});

it("omits the cleared list and preserves options when disabling the last package", async () => {
  const options = { lib: { path: "./lib" } };
  const data = {
    ...initial.data!,
    packages: [{ ...item, afterToggle: [] }],
    config: { "workspace.addons": ["lib"], "workspace.addonOptions": options },
  };
  await receive({ ...initial, data });
  expect(JSON.parse(wrapper.get("pre").text())).toEqual({
    "workspace.addonOptions": options,
  });
  await wrapper.get(".preview button").trigger("click");
  expect(JSON.parse(wrapper.get("pre").text())).toEqual(data.config);
});

it("previews a reset without dropping the package or overriding inherited options", async () => {
  const data = {
    ...initial.data!,
    packages: [
      {
        ...item,
        afterToggle: [],
        features: [
          {
            key: "flag",
            type: "boolean" as const,
            default: false,
            effective: true,
            explicit: true,
            resetToNull: true,
          },
        ],
      },
    ],
    config: { "workspace.addons": ["lib"] },
  };
  await receive({ ...initial, data });
  await wrapper.get("#feature-0").setValue("0");
  expect(JSON.parse(wrapper.get("pre").text())).toEqual({
    "workspace.addons": ["lib"],
    "workspace.addonOptions": { lib: { features: { flag: null } } },
  });
  expect(postMessage).toHaveBeenLastCalledWith({ action: "ready" });
  await wrapper.get(".save-option").trigger("click");
  expect(postMessage).toHaveBeenLastCalledWith({
    action: "option",
    project,
    name: "lib",
    key: "flag",
    reset: true,
  });
});
