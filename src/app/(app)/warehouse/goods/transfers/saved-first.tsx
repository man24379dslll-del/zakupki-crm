"use client";
import { useState, type ReactNode } from "react";
import { draftStore } from "../../sheet";

/** Не даёт принять перемещение, пока в таблице есть несохранённые числа: иначе они пропали бы */
export function SavedFirst({ id, children }: { id: string; children: ReactNode }) {
  const [stop, setStop] = useState(false);
  return (
    <div
      onSubmitCapture={(e) => {
        let draft: string | null = null;
        try {
          draft = sessionStorage.getItem(draftStore("transfer", id));
        } catch {}
        setStop(!!draft);
        if (!draft) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
      {stop && <div role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">В таблице ниже есть несохранённые числа. Сначала нажмите под ней «Сохранить», потом принимайте.</div>}
    </div>
  );
}
