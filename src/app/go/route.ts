import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { safePath } from "@/lib/safe-path";

export const dynamic = "force-dynamic";

/** Ссылка из письма: вошедшего ведёт сразу на страницу, остальных — на вход и потом туда же */
export async function GET(req: Request) {
  const to = safePath(new URL(req.url).searchParams.get("to"));
  redirect((await getCurrentUser()) ? to : `/login?next=${encodeURIComponent(to)}`);
}
