import ExcelJS from "exceljs";
import { have, pickNorm, weeksLeft, type Norms } from "./calc";
import type { MoveItem } from "./api";

/**
 * Таблица «товары × склады»: товары в строках, склады в столбцах (ХАБ — тоже склад).
 * Порядок столбцов как в «По складам»: РЦ, затем каждый ХАБ со своими складами, затем склады, которые снабжаются с РЦ.
 */
export interface MWarehouse {
  id: string;
  name: string;
  kind: "RC" | "HUB" | "STORE";
  parentId: string | null;
  min: number | null;
  target: number | null;
}
export interface MProduct {
  id: string;
  name: string;
  min: number | null;
  target: number | null;
  /** ещё не подтверждён руководителем: в заявки не входит, поэтому без цвета */
  isNew?: boolean;
}
export type Tone = "red" | "amber" | "green" | null;
export interface Matrix {
  groups: { title: string; cols: MWarehouse[] }[];
  /** ignored — товар не учитывается в заявках (газеты, купоны): такие строки идут в конце отдельным блоком */
  rows: { productId: string; name: string; total: number; ignored: boolean; isNew?: boolean; cells: ({ v: number; tone: Tone } | null)[] }[];
}

export function warehouseGroups<W extends { id: string; kind: string; parentId: string | null; name: string }>(list: W[]) {
  const hubs = list.filter((w) => w.kind === "HUB");
  const hubIds = new Set(hubs.map((h) => h.id));
  return [
    { title: "Центральный склад", cols: list.filter((w) => w.kind === "RC") },
    ...hubs.map((h) => ({ title: `ХАБ ${h.name}`, cols: [h, ...list.filter((w) => w.kind === "STORE" && w.parentId === h.id)] })),
    { title: "Напрямую с РЦ", cols: list.filter((w) => w.kind === "STORE" && !(w.parentId && hubIds.has(w.parentId))) },
  ].filter((g) => g.cols.length);
}

const match = (name: string, q: string) => !q || name.toLowerCase().includes(q.trim().toLowerCase());

/** Склады и товары, которые не учитываются в заявках: транзитный склад, газеты и купоны. В таблице — в конце, без цвета */
export interface Hidden {
  warehouses: MWarehouse[];
  products: MProduct[];
}
export const HIDDEN_GROUP = "Не учитываются";
type Cell = { v: number; tone: Tone };

function assemble(warehouses: MWarehouse[], products: MProduct[], hidden: Hidden | undefined, cells: Map<string, Cell>, q: string): Matrix {
  const groups = warehouseGroups(warehouses);
  if (hidden?.warehouses.length) groups.push({ title: HIDDEN_GROUP, cols: [...hidden.warehouses].sort((a, b) => a.name.localeCompare(b.name, "ru")) });
  const cols = groups.flatMap((g) => g.cols);
  const list = [...products.map((p) => ({ p, ignored: false })), ...(hidden?.products ?? []).map((p) => ({ p, ignored: true }))];
  const rows = list
    .filter(({ p }) => match(p.name, q) && cols.some((w) => cells.has(`${w.id}|${p.id}`)))
    .sort((a, b) => Number(a.ignored) - Number(b.ignored) || a.p.name.localeCompare(b.p.name, "ru"))
    .map(({ p, ignored }) => {
      const cs = cols.map((w) => cells.get(`${w.id}|${p.id}`) ?? null);
      return { productId: p.id, name: p.name, total: cs.reduce((a, c) => a + (c?.v ?? 0), 0), ignored, ...(p.isNew && { isNew: true }), cells: cs };
    });
  return { groups, rows };
}

type StockRow = { warehouseId: string; productId: string; qty: number; inTransit: number; avgDaily: number };

/** Остатки с цветом по запасу: красный — закончился или меньше половины нормы, жёлтый — меньше нормы, зелёный — хватает. У РЦ, без продаж и у неучитываемых — без цвета */
export function stockMatrix(d: { warehouses: MWarehouse[]; products: MProduct[]; norms: Norms; rows: StockRow[]; hidden?: Hidden & { rows: StockRow[] } }, q = ""): Matrix {
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const P = new Map(d.products.map((p) => [p.id, p]));
  const cells = new Map<string, Cell>();
  for (const r of d.rows) {
    const w = W.get(r.warehouseId);
    if (!w || !P.has(r.productId)) continue;
    let tone: Tone = null;
    if (w.kind !== "RC" && !P.get(r.productId)!.isNew) {
      const weeks = weeksLeft(have(r), r.avgDaily);
      const min = pickNorm(d.norms.store, w, P.get(r.productId)).min;
      if (weeks !== null) tone = weeks < min / 2 ? "red" : weeks < min ? "amber" : "green";
    }
    cells.set(`${r.warehouseId}|${r.productId}`, { v: r.qty, tone });
  }
  for (const r of d.hidden?.rows ?? []) cells.set(`${r.warehouseId}|${r.productId}`, { v: r.qty, tone: null });
  return assemble(d.warehouses, d.products, d.hidden, cells, q);
}

export type MoveMetric = Exclude<keyof MoveItem, "name">;
export const MOVE_LABEL: Record<MoveMetric, string> = {
  start: "На начало",
  income: "Пришло",
  returned: "Вернули",
  sold: "Продано",
  movedOut: "Отправлено на склады",
  written: "Списано",
  other: "Прочее",
  end: "На конец",
};
export const MOVE_METRICS: MoveMetric[] = ["sold", "income", "returned", "movedOut", "written", "start", "end"];

type MoveRow = { warehouseId: string; productId: string } & Record<MoveMetric, number>;
export function moveMatrix(d: { warehouses: MWarehouse[]; products: MProduct[]; rows: MoveRow[]; hidden?: Hidden & { rows: MoveRow[] } }, metric: MoveMetric, q = ""): Matrix {
  const cells = new Map<string, Cell>();
  for (const r of [...d.rows, ...(d.hidden?.rows ?? [])]) if (r[metric]) cells.set(`${r.warehouseId}|${r.productId}`, { v: r[metric], tone: null });
  return assemble(d.warehouses, d.products, d.hidden, cells, q);
}

const FILL: Record<Exclude<Tone, null>, string> = {
  red: "FFFDE2E2",
  amber: "FFFEF3C7",
  green: "FFE3F5E9",
};

/** Та же таблица в Excel: две строки заголовка (группа и склад), закреплены товар и заголовок */
export async function matrixXlsx(m: Matrix, title: string, legend: boolean) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "CRM закупок";
  const ws = wb.addWorksheet("Таблица");
  const cols = m.groups.flatMap((g) => g.cols);
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { bold: true, size: 12 };
  const head = (r: number, c: number, v: string) => {
    const cell = ws.getCell(r, c);
    cell.value = v;
    cell.font = { bold: true };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF1F5F9" },
    };
    cell.border = { bottom: { style: "thin", color: { argb: "FFCBD5E1" } } };
  };
  head(2, 1, "Товар");
  head(2, 2, "Всего");
  ws.mergeCells(2, 1, 3, 1);
  ws.mergeCells(2, 2, 3, 2);
  let c = 3;
  for (const g of m.groups) {
    head(2, c, g.title);
    if (g.cols.length > 1) ws.mergeCells(2, c, 2, c + g.cols.length - 1);
    for (const w of g.cols) head(3, c++, w.kind === "HUB" ? `ХАБ ${w.name}` : w.name);
  }
  ws.getRow(3).height = 30;
  let at = 4;
  m.rows.forEach((r, i) => {
    if (r.ignored && (i === 0 || !m.rows[i - 1].ignored)) {
      const sep = ws.getRow(at++);
      sep.getCell(1).value = "Не учитываются в заявках: газеты, каталоги, купоны";
      sep.getCell(1).font = { bold: true, color: { argb: "FF64748B" } };
    }
    const row = ws.getRow(at++);
    if (r.ignored) row.font = { color: { argb: "FF64748B" } };
    row.getCell(1).value = r.isNew ? `${r.name} (новый)` : r.name;
    row.getCell(2).value = r.total;
    row.getCell(2).font = { bold: true };
    r.cells.forEach((x, j) => {
      if (!x) return;
      const cell = row.getCell(3 + j);
      cell.value = x.v;
      if (x.tone)
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: FILL[x.tone] },
        };
    });
  });
  ws.getColumn(1).width = 44;
  ws.getColumn(2).width = 11;
  for (let j = 0; j < cols.length; j++) ws.getColumn(3 + j).width = 11;
  for (let j = 2; j <= cols.length + 2; j++) ws.getColumn(j).numFmt = "#,##0.###";
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: 3 }];
  if (legend) {
    at++;
    const notes: [Exclude<Tone, null>, string][] = [
      ["red", "закончился или запаса меньше половины нормы"],
      ["amber", "запаса меньше нормы"],
      ["green", "запаса хватает"],
    ];
    notes.forEach(([t, text], i) => {
      ws.getCell(at + i, 2).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: FILL[t] },
      };
      ws.getCell(at + i, 1).value = text;
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
