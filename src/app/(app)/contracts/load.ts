import "server-only";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { docTitle, termLabel } from "@/lib/contracts";
import { addMonths, today } from "@/lib/format";
import { loadContracts } from "@/lib/services/contracts";
import { selectOptions, opt } from "@/lib/services/refs";

import { can, PERMS, type SessionUser } from "@/lib/permissions";

/** Всё для формы: списки, основной договор, с какого месяца начать график */
export async function formData(u: SessionUser, o: { supplierId?: string | null; parentId?: string | null; docId?: string; legalId?: string | null; productIds?: string[] }) {
  const [refs, root] = await Promise.all([selectOptions({ inactive: [o.legalId] }), o.parentId ? loadContracts(sql`r.id = ${o.parentId}::uuid`).then((x) => x[0]) : undefined]);
  const t = schema.supplierContracts;
  const others = o.docId && o.supplierId ? await db.select().from(t).where(and(eq(t.supplierId, o.supplierId), isNull(t.parentId), isNull(t.deletedAt), ne(t.id, o.docId))) : [];
  // товар из договора мог стать неактивным — в списке он всё равно нужен
  const known = new Set(refs.products.map((p) => p.id));
  const extra = [...new Map((root?.docs ?? []).flatMap((d) => d.stages).map((s) => [s.productId, { id: s.productId, name: s.product }])).values()].filter((p) => !known.has(p.id));
  for (const id of o.productIds ?? []) if (!known.has(id) && !extra.some((e) => e.id === id)) {
    const [p] = await db.select({ id: schema.products.id, name: schema.products.name }).from(schema.products).where(eq(schema.products.id, id));
    if (p) extra.push(p);
  }
  const last = root?.plan.lines.at(-1)?.month;
  return {
    root,
    suppliers: opt(refs.suppliers),
    legal: opt(refs.legal),
    products: opt([...refs.products, ...extra]),
    parent: root ? { id: root.id, title: `${root.title} · ${root.supplier}`, term: termLabel(root.until, today()) } : null,
    parents: others.map((c) => ({ value: c.id, label: docTitle(c) })),
    firstMonth: last ? addMonths(last, 1) : `${today().slice(0, 7)}-01`,
    canCreateProduct: can(u, PERMS.productsEdit),
  };
}

