"use client";
import Link from "next/link";
import { useState } from "react";
import { Combobox, type ComboOption } from "@/components/combobox";

const label = "mb-1 block text-xs font-medium text-slate-600";
const hint = "mt-1 block text-xs text-slate-500";

/** Склад и ответственный: при выборе склада ответственный подставляется из «Кому и от кого» (по связи или по городу) */
export function WarehouseAndPerson({
  warehouses,
  people,
  byWarehouse,
  v,
}: {
  warehouses: ComboOption[];
  people: ComboOption[];
  byWarehouse: Record<string, string>;
  v?: { warehouseId: string; responsibleName: string | null };
}) {
  const [name, setName] = useState(v?.responsibleName ?? "");
  const [auto, setAuto] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  function pickWarehouse(id: string) {
    const fio = byWarehouse[id];
    setMissing(fio ? null : (warehouses.find((w) => w.value === id)?.label ?? null));
    // вписанное руками не затираем
    if (name && !auto) return;
    setName(fio ?? "");
    setAuto(!!fio);
    setVer((x) => x + 1);
  }
  return (
    <>
      <label className="block">
        <span className={label}>
          Склад <span className="text-rose-500">*</span>
        </span>
        <Combobox name="warehouseId" required placeholder="Выберите склад" defaultValue={v?.warehouseId ?? ""} options={warehouses} onPick={pickWarehouse} />
      </label>
      <div className="block sm:col-span-1 lg:col-span-2">
        <span className={label}>
          Ответственный <span className="text-rose-500">*</span>
        </span>
        <Combobox
          key={ver}
          name="responsibleName"
          free
          placeholder="ФИО — подставится по складу"
          defaultValue={name}
          options={people}
          onPick={(x) => {
            setName(x);
            setAuto(false);
          }}
        />
        {missing ? (
          <span className="mt-1 block text-xs text-amber-700">
            Для склада «{missing}» ответственного нет в{" "}
            <Link href="/stock/contacts" className="font-medium underline">
              «Кому и от кого»
            </Link>
            . Выберите из списка или впишите ФИО — и, пожалуйста, добавьте получателя этого склада туда.
          </span>
        ) : (
          <span className={hint}>{auto ? "Из «Кому и от кого» — по складу" : "Из «Кому и от кого» или впишите ФИО"}</span>
        )}
      </div>
    </>
  );
}
