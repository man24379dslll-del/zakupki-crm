import JSZip from "jszip";

const MAX_XML = 30 * 1024 * 1024;
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Текст Word-файла: абзацы и ячейки таблиц — с новой строки. null — это не .docx или файл повреждён */
export async function docxText(buf: Buffer): Promise<{ text: string; revisions: boolean } | null> {
  try {
    const f = (await JSZip.loadAsync(buf)).file("word/document.xml");
    // размер после распаковки: файл в несколько килобайт может развернуться в гигабайты
    const size = (f as unknown as { _data?: { uncompressedSize?: number } } | null)?._data?.uncompressedSize ?? Infinity;
    if (!f || size > MAX_XML) return null;
    const xml = await f.async("string");
    const text = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab(?:\s[^>]*)?\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>|<\/w:p>|<w:noBreakHyphen\/>/g)]
      .map((m) => (m[1] !== undefined ? m[1] : m[0].startsWith("<w:tab") ? " " : m[0].startsWith("<w:noBreak") ? "-" : "\n"))
      .join("")
      .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (a, d, h, n) => (d || h ? String.fromCodePoint(d ? Number(d) : parseInt(h, 16)) : (ENT[n] ?? a)))
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return { text, revisions: /<w:(?:ins|del|moveFrom|moveTo)\s/.test(xml) };
  } catch {
    return null;
  }
}
