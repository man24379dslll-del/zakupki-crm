"use client";
import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ExpectedProduct } from "@/lib/expected";
import { fmtDate, fmtQty, orderNo } from "@/lib/format";
import { cn, Td } from "@/components/ui";

const unit = (u: string) => (u && u !== "шт" ? ` ${u}` : "");

/** Строки «По товарам»: нажатие раскрывает заказы, из которых сложился остаток */
export function ProductRows({ rows, openAll }: { rows: ExpectedProduct[]; openAll: boolean }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(openAll ? rows.map((r) => r.productId) : []));
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  return (
    <tbody>
      {rows.map((p) => {
        const isOpen = open.has(p.productId);
        return (
          <Fragment key={p.productId}>
            <tr className={cn("cursor-pointer hover:bg-slate-50", isOpen && "bg-slate-50")} onClick={() => toggle(p.productId)}>
              <Td>
                <button type="button" aria-expanded={isOpen} className="flex items-start gap-1.5 text-left font-medium text-slate-900">
                  <ChevronRight size={16} className={cn("mt-0.5 shrink-0 text-slate-400 transition", isOpen && "rotate-90")} />
                  {p.product}
                </button>
              </Td>
              <Td right>{fmtQty(p.ordered)}</Td>
              <Td right>{fmtQty(p.delivered)}</Td>
              <Td right>{p.left > 0 ? <b className="text-slate-900">{fmtQty(p.left)}{unit(p.unit)}</b> : <span className="text-emerald-700">всё пришло</span>}</Td>
              <Td right>
                {p.overdue > 0 ? (
                  <>
                    <span className="font-medium text-rose-600">{fmtQty(p.overdue)}</span>
                    <div className="text-xs text-slate-500">с {fmtDate(p.overdueSince)}</div>
                  </>
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </Td>
              <Td className="whitespace-nowrap">{p.nextDue ? fmtDate(p.nextDue) : <span className="text-slate-400">—</span>}</Td>
            </tr>
            {isOpen &&
              p.lines.map((l, i) => (
                <tr key={i} className="bg-slate-50/60 text-xs">
                  <Td className="pl-9 text-xs">
                    <Link href={`/orders/${l.orderId}`} className="font-medium text-brand-700 hover:underline">
                      {orderNo(l.number)}
                    </Link>{" "}
                    <span className="text-slate-500">
                      {l.supplier}
                      {l.invoiceNumber && `, сч. ${l.invoiceNumber}`}
                    </span>
                  </Td>
                  <Td right className="text-xs">{fmtQty(l.qty)}</Td>
                  <Td right className="text-xs">{fmtQty(l.delivered)}</Td>
                  <Td right className="text-xs">{l.left > 0 ? fmtQty(l.left) : <span className="text-emerald-700">пришло</span>}</Td>
                  <Td right className="text-xs">{l.isOverdue ? <span className="text-rose-600">срок {fmtDate(l.due)}</span> : ""}</Td>
                  <Td className="whitespace-nowrap text-xs">
                    {!l.isOverdue && l.left > 0 && <span className="mr-3">{l.due ? fmtDate(l.due) : "без срока"}</span>}
                    {l.left > 0 && (
                      <Link href={`/orders/${l.orderId}#deliver`} className="font-medium text-brand-700 hover:underline">
                        Принять →
                      </Link>
                    )}
                  </Td>
                </tr>
              ))}
          </Fragment>
        );
      })}
    </tbody>
  );
}
