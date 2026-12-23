import { can, PERMS, type Perm, type SessionUser } from "./permissions";

/** Разделы модуля «Настройки»: меню в layout.tsx, страницы /settings/<key> */
export const SETTINGS_SECTIONS = [
  { key: "import", label: "Импорт Excel", icon: "upload", perm: PERMS.importRun, help: "import" },
  { key: "refs", label: "Справочники", icon: "refs", perm: PERMS.settingsEdit, help: "refs" },
  { key: "audit", label: "Журнал действий", icon: "history", perm: PERMS.auditView, help: "audit" },
  { key: "deleted", label: "Удалённые", icon: "trash", perm: PERMS.deleteRecords, help: "deleted" },
  { key: "params", label: "Параметры и копии", icon: "sliders", perm: PERMS.settingsEdit, help: "refs" },
] as const satisfies readonly { key: string; label: string; icon: string; perm: Perm; help: string }[];

export const settingsSections = (u: SessionUser) => SETTINGS_SECTIONS.filter((s) => can(u, s.perm));
