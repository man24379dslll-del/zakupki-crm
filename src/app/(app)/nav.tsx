"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { moduleOf, withModule, type ModuleKey } from "@/lib/modules";
import { Home, ClipboardList, Truck, Building2, Package, Wallet, CheckSquare, BarChart3, Users, Settings, BookOpen, Boxes, Send, SlidersHorizontal, ShoppingCart, FileText, Contact, ClipboardCheck, FileMinus, Warehouse, Clock, PackageCheck, MessageSquareWarning, CalendarRange, Target, Banknote, Tags, IdCard, Undo2, FileUp, FileSignature, BookMarked, History, Trash2, PackagePlus, Landmark, ArrowLeftRight, HandCoins } from "lucide-react";

const icons = { new: PackagePlus, home: Home, orders: ClipboardList, truck: Truck, building: Building2, box: Package, wallet: Wallet, check: CheckSquare, chart: BarChart3, users: Users, settings: Settings, book: BookOpen, boxes: Boxes, send: Send, sliders: SlidersHorizontal, cart: ShoppingCart, file: FileText, contact: Contact, count: ClipboardCheck, writeoff: FileMinus, warehouse: Warehouse, clock: Clock, output: PackageCheck, complaint: MessageSquareWarning, schedule: CalendarRange, plan: Target, pay: Banknote, tariff: Tags, staff: IdCard, returns: Undo2, upload: FileUp, contract: FileSignature, refs: BookMarked, history: History, trash: Trash2, fin: Landmark, moves: ArrowLeftRight, handover: HandCoins };
export type NavItem = { href: string; label: string; icon: keyof typeof icons; badge?: number; badgeTone?: "red" };

/** Модули программы. Новый модуль: добавить сюда и в src/lib/modules.ts, его меню — в layout.tsx, право доступа — в permissions.ts */
const MODULES: { key: ModuleKey; href: string; label: string; icon: keyof typeof icons }[] = [
  { key: "purchases", href: "/", label: "Закупки", icon: "cart" },
  { key: "stock", href: "/stock", label: "Остатки", icon: "boxes" },
  { key: "warehouse", href: "/warehouse", label: "Склады", icon: "warehouse" },
  { key: "fin", href: "/fin", label: "Фин СРМ", icon: "fin" },
  { key: "users", href: "/users", label: "Пользо\u00adватели", icon: "users" }, // мягкий перенос: в полосе справа не помещается
  { key: "settings", href: "/settings", label: "Настройки", icon: "settings" },
];
/** Модуль, в котором человек сейчас */
function useModule(): ModuleKey {
  const param = useSearchParams().get("module");
  return moduleOf(usePathname(), param);
}

/** Ссылка на общую страницу (уведомления, профиль): меню остаётся от текущего модуля */
export function ModuleLink({ href, ...props }: Omit<React.ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={withModule(href, useModule())} {...props} />;
}

/** Переключатель модулей: полоса справа, на телефоне — кнопки над меню. Один модуль — переключать нечего */
export function ModuleSwitcher({ allowed, inMenu }: { allowed: ModuleKey[]; inMenu?: boolean }) {
  const current = useModule();
  const list = MODULES.filter((m) => allowed.includes(m.key));
  if (list.length < 2) return null;
  return (
    <nav aria-label="Модули" className={inMenu ? "mx-2 mb-3 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 lg:hidden" : "flex flex-col items-center gap-1 px-1 py-3"}>
      {!inMenu && <div className="mb-1 text-[10px] font-medium text-slate-400">Модули</div>}
      {list.map((m) => {
        const Icon = icons[m.icon];
        const active = m.key === current;
        return (
          <Link
            key={m.key}
            href={m.href}
            aria-current={active ? "page" : undefined}
            title={`Модуль «${m.label.replace("\u00ad", "")}»`}
            className={clsx(
              "flex items-center justify-center font-medium",
              inMenu ? "flex-1 gap-1.5 rounded-md px-2 py-1.5 text-xs" : "w-full flex-col gap-1 rounded-lg px-0.5 py-2 text-center text-[10.5px] leading-tight",
              active ? (inMenu ? "bg-white text-brand-700 shadow-sm" : "bg-brand-50 text-brand-700") : "text-slate-500 hover:bg-slate-50 hover:text-slate-900",
            )}
          >
            <Icon size={inMenu ? 15 : 20} strokeWidth={1.8} />
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Показывает содержимое только в своём модуле */
export function InModule({ module, children }: { module: ModuleKey; children: React.ReactNode }) {
  return useModule() === module ? <>{children}</> : null;
}

/** Показывает содержимое только на одной странице — первой в меню модуля */
export function OnPage({ href, children }: { href: string | undefined; children: React.ReactNode }) {
  return usePathname() === href ? <>{children}</> : null;
}

export function NavLinks({ items }: { items: NavItem[] }) {
  const path = usePathname();
  return (
    <nav className="space-y-0.5 px-2">
      {items.map((it) => {
        const active = it.href === "/" ? path === "/" : it.href === "/stock" ? path === "/stock" || /^\/stock\/[wp]\//.test(path) : it.href === "/warehouse/goods" ? path === it.href || /^\/warehouse\/goods\/(p|moves)(\/|$)/.test(path) : it.href === "/warehouse/goods/setup" ? /^\/warehouse\/goods\/(setup|crm)(\/|$)/.test(path) : it.href === "/fin" ? path === "/fin" || path.startsWith("/fin/desks/") : path.startsWith(it.href);
        const Icon = icons[it.icon];
        return (
          <Link
            key={it.href}
            href={it.href}
            className={clsx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium", active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900")}
          >
            <Icon size={18} strokeWidth={1.8} />
            <span className="flex-1">{it.label}</span>
            {!!it.badge && (
              <span className={clsx("rounded-full px-1.5 text-xs font-semibold", it.badgeTone === "red" ? "bg-rose-100 text-rose-700" : "bg-slate-100 text-slate-600")}>{it.badge}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
