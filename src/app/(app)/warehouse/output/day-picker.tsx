"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { inputClass } from "@/components/ui";

/** Выбор дня. Переход — обычной ссылкой, чтобы сработало предупреждение о несохранённом; с паузой — пока дату набирают с клавиатуры */
export function DayPicker({ date, max, base = "/warehouse/output" }: { date: string; max: string; base?: string }) {
  const [v, setV] = useState(date);
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => setV(date), [date]);
  useEffect(() => {
    if (v === date || !/^20\d{2}-\d{2}-\d{2}$/.test(v) || v > max) return;
    const t = setTimeout(() => {
      link.current?.click();
      setV(date); // если от перехода отказались, на экране остаётся прежний день
    }, 700);
    return () => clearTimeout(t);
  }, [v, date, max]);
  return (
    <>
      <input type="date" aria-label="День" value={v} max={max} onChange={(e) => setV(e.target.value)} className={inputClass + " !w-40 !py-1"} />
      <Link ref={link} href={`${base}?date=${v || date}`} className="hidden" aria-hidden tabIndex={-1} />
    </>
  );
}
