"use client";
import { useEffect } from "react";
import { markLinkRead } from "@/app/actions/common";

/** Задача открыта — её уведомления прочитаны */
export function MarkRead({ link }: { link: string }) {
  useEffect(() => {
    void markLinkRead(link);
  }, [link]);
  return null;
}
