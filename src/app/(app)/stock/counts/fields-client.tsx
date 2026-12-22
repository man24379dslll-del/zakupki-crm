"use client";
import { useState } from "react";
import { Combobox, type ComboOption } from "@/components/combobox";
import { samePerson } from "@/lib/stock/count";

const label = "mb-1 block text-xs font-medium text-slate-600";
const hint = "mt-1 block text-xs text-slate-500";
const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none";

/** Склад и ответственный: при выборе склада ответственный подставляется из «Кому и от кого» */
export function WarehouseAndPerson({
  warehouses,
  people,
  byWarehouse,
  v,
}: {
  warehouses: ComboOption[];
  people: (ComboOption & { name: string })[];
  byWarehouse: Record<string, string>;
  v?: { warehouseId: string; responsibleId: string | null; responsibleName: string | null };
}) {
  const [userId, setUserId] = useState(v?.responsibleId ?? "");
  const [name, setName] = useState(v?.responsibleName ?? "");
  const [auto, setAuto] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  function pickWarehouse(id: string) {
    const fio = byWarehouse[id];
    if (!fio) return setAuto(null);
    // не затираем то, что вписали руками
    if ((userId && !auto) || (name && name !== auto)) return;
    const u = people.find((p) => samePerson(fio, p.name));
    setAuto(fio);
    setUserId(u?.value ?? "");
    setName(u ? "" : fio);
    setVer((x) => x + 1);
  }
  return (
    <>
      <label className="block">
        <span className={label}>
          Склад <span className="text-rose-500">*</span>
        </span>
        <Combobox name="warehouseId" required placeholder="Выберите склад" defaultValue={v?.warehouseId ?? ""} options={warehouses} onPick={pickWarehouse} />
        {auto && <span className={hint}>Ответственный — из «Кому и от кого»: {auto}</span>}
      </label>
      <label className="block">
        <span className={label}>Ответственный — сотрудник</span>
        <Combobox
          key={ver}
          name="responsibleId"
          placeholder="Нет в программе"
          defaultValue={userId}
          options={people}
          onPick={(x) => {
            setUserId(x);
            setAuto(null);
          }}
        />
        <span className={hint}>Получит уведомление и сам внесёт пересчёт</span>
      </label>
      <label className="block">
        <span className={label}>…или ФИО, если нет входа в программу</span>
        <input
          name="responsibleName"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setAuto(null);
          }}
          placeholder="Подставится по складу"
          className={input}
        />
        <span className={hint}>Пересчёт тогда вносится бланком Excel</span>
      </label>
    </>
  );
}
