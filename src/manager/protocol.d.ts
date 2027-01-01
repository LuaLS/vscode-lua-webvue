export type Scalar = string | number | boolean;

export interface AddonFeature {
  key: string;
  type: "boolean" | "enum" | "number" | "string";
  default: Scalar;
  values?: Scalar[];
  effective: Scalar;
  explicit?: Scalar;
  resetToNull?: boolean;
  description?: string;
}

export interface AddonItem {
  name: string;
  description?: string;
  descriptionZh?: string;
  tags?: string[];
  apis?: string;
  explicit: boolean;
  afterToggle?: string[];
  parents: string[];
  dependencies: string[];
  installed: boolean;
  path?: string;
  revision?: number;
  available?: number;
  size?: number;
  error?: string;
  features: AddonFeature[];
}

export interface AddonSnapshot {
  format: 1;
  projects: string[];
  project?: string;
  path?: string;
  hasConfig?: boolean;
  config?: Record<string, unknown>;
  packages: AddonItem[];
  warnings: string[];
}

export interface PanelState {
  lang: string;
  messages?: Record<string, string>;
  projects: { dir: string; label: string }[];
  project?: string;
  data?: AddonSnapshot;
  busy: boolean;
  error?: string;
  notice?: string;
  destination?: { name: string; path: string };
}

export type PanelRequest =
  | { action: "ready" | "reload" }
  | { action: "select"; project: string }
  | {
      action:
        | "chooseDirectory"
        | "install"
        | "uninstall"
        | "update"
        | "refresh"
        | "option"
        | "openConfig";
      project: string;
      name?: string;
      key?: string;
      value?: string;
      reset?: boolean;
      offline?: boolean;
      projectCopy?: boolean;
      options?: Record<string, string>;
    };
