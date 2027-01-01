export const MODULE_KEYS = ["purchases", "stock", "warehouse", "fin", "users", "settings"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];
export const MODULE_LABEL: Record<ModuleKey, string> = { purchases: "Закупки", stock: "Остатки", warehouse: "Склады", fin: "Фин СРМ", users: "Пользователи", settings: "Настройки" };

/** Страницы без своего модуля: открываются в том, где человек сейчас. Модуль — в адресе: ?module=warehouse */
const SHARED = ["/notifications", "/whats-new", "/profile"];
export const isShared = (href: string) => SHARED.includes(href.split(/[?#]/)[0]);

export function moduleOf(path: string, param?: string | null): ModuleKey {
  if (isShared(path)) return MODULE_KEYS.find((m) => m === param) ?? "purchases";
  return MODULE_KEYS.find((m) => path === `/${m}` || path.startsWith(`/${m}/`)) ?? "purchases";
}

/** Ссылка на общую страницу с сохранением модуля; остальные ссылки не меняются */
export function withModule(href: string, module: ModuleKey) {
  if (!isShared(href) || module === "purchases") return href;
  const [path, hash] = href.split("#");
  return `${path}${path.includes("?") ? "&" : "?"}module=${module}${hash ? `#${hash}` : ""}`;
}
