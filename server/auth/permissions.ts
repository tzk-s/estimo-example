// 権限の判定（docs/permissions.md の権限表）。usecases の最初に呼ぶ。
import "server-only";
import { AppError } from "@/server/errors";
import type { ActorContext } from "./actor";

// 管理者だけができる操作。組織の外の ID かどうかを調べる前に判定するので、
// メンバーには、ID が存在するかどうかにかかわらず 403 を返す。
export const requireAdmin = (actor: ActorContext): void => {
  if (actor.role !== "ADMIN") {
    throw new AppError("FORBIDDEN", "この操作は管理者だけができます。");
  }
};
