import type { TFunction } from "i18next";

export const UNIFIED_SECTIONS = ["general", "library", "ai", "private-space", "access-backup", "tasks"] as const;
export type UnifiedSettingsSection = (typeof UNIFIED_SECTIONS)[number];

export const ALL_SETTINGS_SECTION_INPUTS = [...UNIFIED_SECTIONS, "access", "system"] as const;
export type UnifiedSettingsSectionInput = (typeof ALL_SETTINGS_SECTION_INPUTS)[number];

const LEGACY_SECTION_MAP = new Map<string, UnifiedSettingsSection>([
  ["general", "general"],
  ["library", "library"],
  ["ai", "ai"],
  ["private-space", "private-space"],
  ["access-backup", "access-backup"],
  ["tasks", "tasks"],
  ["access", "access-backup"],
  ["system", "ai"],
]);

export function resolveUnifiedSection(raw: string | undefined, _isAdmin: boolean): UnifiedSettingsSection {
  if (!raw) return "general";
  return LEGACY_SECTION_MAP.get(raw) ?? "general";
}

export const SETTINGS_SEARCH_ITEMS = [
  {
    id: "setting-appearance",
    section: "general",
    titleKey: "unifiedSettings.searchItems.appearance",
    descKey: "unifiedSettings.searchItems.appearanceDesc",
    keywords: ["appearance", "theme", "language", "外观", "主题", "语言", "防窥", "老板键", "privacy veil"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-account",
    section: "general",
    titleKey: "unifiedSettings.searchItems.account",
    descKey: "unifiedSettings.searchItems.accountDesc",
    keywords: ["account", "password", "profile", "账号", "密码", "头像", "分享"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-scan",
    section: "library",
    titleKey: "unifiedSettings.searchItems.scan",
    descKey: "unifiedSettings.searchItems.scanDesc",
    keywords: [
      "scan",
      "folder",
      "directory",
      "library",
      "扫描",
      "扫盘",
      "目录",
      "图库",
      "极速入库",
      "定时补齐",
      "ingest",
    ],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-faces",
    section: "library",
    titleKey: "unifiedSettings.searchItems.faces",
    descKey: "unifiedSettings.searchItems.facesDesc",
    keywords: ["face", "faces", "cluster", "rescan", "model", "人脸", "重扫", "聚类", "人物", "模型"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-movies",
    section: "library",
    titleKey: "unifiedSettings.searchItems.movies",
    descKey: "unifiedSettings.searchItems.moviesDesc",
    keywords: ["movie", "video", "movies", "电影", "影视", "视频库"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-idle-recognition",
    section: "ai",
    titleKey: "unifiedSettings.searchItems.idleRecognition",
    descKey: "unifiedSettings.searchItems.idleRecognitionDesc",
    keywords: ["idle", "auto", "recognition", "run now", "空闲", "自动识别", "立即运行", "静默", "计划"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-content-review",
    section: "ai",
    titleKey: "unifiedSettings.searchItems.review",
    descKey: "unifiedSettings.searchItems.reviewDesc",
    keywords: ["aigc", "nsfw", "review", "sensitive", "水印", "watermark", "敏感", "AI 生成", "审阅"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-optional-components",
    section: "ai",
    titleKey: "unifiedSettings.searchItems.components",
    descKey: "unifiedSettings.searchItems.componentsDesc",
    keywords: ["component", "extension", "onnx", "model", "watermark", "可选", "扩展", "组件", "下载", "模型", "水印"],
    adminOnly: true,
    opsDrawer: false,
  },
  {
    id: "setting-comfyui",
    section: "ai",
    titleKey: "unifiedSettings.searchItems.comfyui",
    descKey: "unifiedSettings.searchItems.comfyuiDesc",
    keywords: ["comfyui", "restore", "ltx", "video restore", "ai 修复", "自动启停", "空闲关闭"],
    adminOnly: true,
    opsDrawer: false,
  },
  {
    id: "setting-features",
    section: "ai",
    titleKey: "unifiedSettings.searchItems.features",
    descKey: "unifiedSettings.searchItems.featuresDesc",
    keywords: ["feature", "face model", "caption", "clip", "ocr", "功能开关", "模型切换", "语义", "运维"],
    adminOnly: true,
    opsDrawer: true,
  },
  {
    id: "setting-private-space",
    section: "private-space",
    titleKey: "unifiedSettings.searchItems.privateSpace",
    descKey: "unifiedSettings.searchItems.privateSpaceDesc",
    keywords: ["private", "vault", "passphrase", "gesture", "8001", "私密", "保险箱", "口令", "手势", "自动私密"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-access",
    section: "access-backup",
    titleKey: "unifiedSettings.searchItems.access",
    descKey: "unifiedSettings.searchItems.accessDesc",
    keywords: [
      "lan",
      "qr",
      "phone",
      "mobile",
      "remote",
      "8000",
      "8001",
      "局域网",
      "扫码",
      "手机",
      "远程",
      "纯本地",
      "访问",
    ],
    adminOnly: true,
    opsDrawer: false,
  },
  {
    id: "setting-backup",
    section: "access-backup",
    titleKey: "unifiedSettings.searchItems.backup",
    descKey: "unifiedSettings.searchItems.backupDesc",
    keywords: ["backup", "restore", "recovery", "sqlite", "export", "备份", "恢复", "导出", "异地", "定时备份"],
    adminOnly: true,
    opsDrawer: false,
  },
  {
    id: "setting-tasks",
    section: "tasks",
    titleKey: "unifiedSettings.searchItems.tasks",
    descKey: "unifiedSettings.searchItems.tasksDesc",
    keywords: ["task", "job", "queue", "progress", "任务", "队列", "进度", "后台"],
    adminOnly: false,
    opsDrawer: false,
  },
  {
    id: "setting-diagnostics",
    section: "tasks",
    titleKey: "unifiedSettings.searchItems.diagnostics",
    descKey: "unifiedSettings.searchItems.diagnosticsDesc",
    keywords: ["diagnostics", "log", "health", "service", "users", "体检", "日志", "诊断", "服务", "用户"],
    adminOnly: true,
    opsDrawer: false,
  },
  {
    id: "setting-ops",
    section: "tasks",
    titleKey: "unifiedSettings.searchItems.ops",
    descKey: "unifiedSettings.searchItems.opsDesc",
    keywords: ["smtp", "email", "error report", "site", "public gallery", "邮件", "错误上报", "站点", "运维", "高级"],
    adminOnly: true,
    opsDrawer: true,
  },
] as const;

export type SettingsSearchEntry = (typeof SETTINGS_SEARCH_ITEMS)[number];

export function filterSettingsSearch(query: string, isAdmin: boolean, t: TFunction): SettingsSearchEntry[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const tokens = normalized.split(/\s+/).filter(Boolean);
  return SETTINGS_SEARCH_ITEMS.filter(item => {
    if (item.adminOnly && !isAdmin) return false;
    const haystack = [t(item.titleKey), t(item.descKey), ...item.keywords].join(" ").toLowerCase();
    return tokens.every(token => haystack.includes(token));
  });
}
