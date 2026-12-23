/** Путь внутри программы из адресной строки. Чужой адрес («//сайт», «https://…», «/\сайт») заменяется главной */
export function safePath(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  return /^\/(?!\/)[\w\-./?=&%]*$/.test(s) ? s : "/";
}
