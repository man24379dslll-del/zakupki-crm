"use client";
/**
 * Новогоднее оформление (период — src/lib/season.ts). Всё декоративное: не ловит клики, скрыто от экранных дикторов и при печати.
 * Снег идёт позади карточек и таблиц (-z-10), чтобы не мешать читать; каждый может выключить его у себя (запоминается в браузере).
 * Анимации — globals.css; при системной настройке «меньше движения» они отключаются.
 */
import { useEffect, useState } from "react";

const KEY = "ny-snow";
const EVENT = "ny-snow-change";
const read = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

/** Включён ли снег у этого сотрудника; до загрузки страницы — null */
function useSnow() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    const sync = () => setOn(read());
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  return on;
}

// положение, размер и скорость снежинок — из номера, без случайных чисел: сервер и браузер рисуют одинаково
const FLAKES = Array.from({ length: 40 }, (_, i) => ({
  left: (i * 37.7) % 100,
  size: 9 + ((i * 7) % 13),
  duration: 14 + ((i * 11) % 16),
  delay: -((i * 5.3) % 30),
  drift: (i % 2 ? 1 : -1) * (14 + ((i * 13) % 40)),
  opacity: 0.45 + ((i * 3) % 5) / 10,
}));

export function Snow() {
  const on = useSnow();
  if (!on) return null;
  return (
    <div aria-hidden className="ny-snow pointer-events-none fixed inset-0 -z-10 overflow-hidden print:hidden">
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="ny-flake"
          style={{ left: `${f.left}%`, width: f.size, height: f.size, opacity: f.opacity, animationDuration: `${f.duration}s`, animationDelay: `${f.delay}s`, ["--ny-drift" as string]: `${f.drift}px` }}
        />
      ))}
    </div>
  );
}

/** Кнопка в меню: выключить или включить снег у себя */
export function SnowToggle() {
  const on = useSnow();
  if (on === null) return null;
  return (
    <button
      type="button"
      className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-sm text-slate-500 hover:bg-slate-50 hover:text-slate-800"
      onClick={() => {
        try {
          localStorage.setItem(KEY, on ? "off" : "on");
        } catch {}
        window.dispatchEvent(new Event(EVENT));
      }}
    >
      {on ? "Выключить снег" : "Включить снег"}
    </button>
  );
}

const BULBS = [
  { x: 15, y: 9, c: "#e5484d" },
  { x: 45, y: 13.5, c: "#f5a524" },
  { x: 75, y: 13.5, c: "#30a46c" },
  { x: 105, y: 9, c: "#3b6cf0" },
];

/** Гирлянда под шапкой: лежит в верхнем отступе страницы и уезжает вместе с ней при прокрутке */
export function Garland() {
  return (
    <div aria-hidden className="pointer-events-none relative print:hidden">
      <svg className="absolute inset-x-0 top-0 h-6 w-full">
        <defs>
          <pattern id="ny-garland" width="120" height="24" patternUnits="userSpaceOnUse">
            <path d="M0 0 Q60 18 120 0" fill="none" stroke="#64748b" strokeWidth="1" />
            {BULBS.map((b, i) => (
              <g key={i} className="ny-bulb" style={{ animationDelay: `${i * 0.7}s` }}>
                <circle cx={b.x} cy={b.y} r="6.5" fill={b.c} opacity="0.18" />
                <ellipse cx={b.x} cy={b.y} rx="2.8" ry="3.8" fill={b.c} />
              </g>
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="24" fill="url(#ny-garland)" />
      </svg>
    </div>
  );
}

/** Колпак на логотипе; родитель должен быть relative */
export function SantaHat({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 40 30" className={`pointer-events-none absolute ${className ?? ""}`}>
      <path d="M5 23 C8 9 19 2 30 6 C35 8 37 13 36 18 C33 13 29 12 27 13 C30 16 31 20 31 23 Z" fill="#e5484d" />
      <path d="M27 13 C30 16 31 20 31 23 L25 23 C26 19 26 16 27 13 Z" fill="#c93338" />
      <rect x="2" y="21" width="32" height="7" rx="3.5" fill="#fff" stroke="#dbe2ec" strokeWidth="0.8" />
      <circle cx="36" cy="19.5" r="3.6" fill="#fff" stroke="#dbe2ec" strokeWidth="0.8" />
    </svg>
  );
}

const fir = (x: number, base: number, h: number) => {
  const w = h * 0.62;
  const tier = (top: number, height: number, width: number) => `M${x} ${top} L${x + width / 2} ${top + height} L${x - width / 2} ${top + height} Z`;
  return [tier(base - h, h * 0.42, w * 0.6), tier(base - h * 0.76, h * 0.42, w * 0.8), tier(base - h * 0.48, h * 0.42, w)].join(" ");
};

/** Открытка на первой странице каждого модуля: отсчёт до праздника и зимний лес */
export function NewYearBanner({ title, text }: { title: string; text: string }) {
  return (
    <div className="relative mb-5 overflow-hidden rounded-xl bg-gradient-to-r from-[#16307f] to-[#2856e0] px-5 py-4 text-white print:hidden">
      <svg aria-hidden viewBox="0 0 360 80" preserveAspectRatio="xMaxYMax slice" className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-[360px] sm:block">
        {[[40, 14], [92, 26], [150, 12], [205, 22], [262, 10], [318, 20], [345, 40], [120, 44], [235, 46]].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={i % 3 ? 1.3 : 2} fill="#fff" opacity={i % 2 ? 0.55 : 0.85} />
        ))}
        <path d={[fir(170, 72, 34), fir(212, 74, 46), fir(330, 74, 40)].join(" ")} fill="#1e7a5a" opacity="0.75" />
        <path d={fir(272, 76, 62)} fill="#2fa577" />
        <path d="M272 8 l1.9 4 4.4 .5 -3.3 3 .9 4.3 -3.9 -2.2 -3.9 2.2 .9 -4.3 -3.3 -3 4.4 -.5 Z" fill="#ffd166" />
        {[[266, 34, "#ffd166"], [279, 42, "#ff7b7f"], [263, 55, "#ff7b7f"], [283, 63, "#ffd166"], [271, 66, "#9fc2ff"]].map(([x, y, c], i) => (
          <circle key={i} cx={x as number} cy={y as number} r="2.4" fill={c as string} />
        ))}
        <path d="M0 80 C70 79 110 69 180 72 S300 76 360 69 L360 80 Z" fill="#dbe7ff" />
      </svg>
      <div className="relative sm:max-w-[60%]">
        <div className="text-lg font-semibold">{title}</div>
        <div className="mt-0.5 text-sm text-blue-100">{text}</div>
      </div>
    </div>
  );
}
