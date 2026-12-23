// 操作する人（ActorContext）。usecases は第 1 引数に必ずこれを受け取り、認可を判定する。
// ActorContext は、このモジュールの resolveActor だけが作れる（docs/architecture.md）。
//
// ログインした利用者（principal）と、操作する人物（acting：profileId 〜 personaKey）を分けて持つ（docs/demo-design.md）。
// - 通常の利用者：acting は本人の所属。
// - デモの訪問者：acting は、デモのセッションで今演じている架空の人物の所属。
// 権限の判定（role）と業務処理は、どちらも同じコードを通る。デモであるかの判定には principal を使う。
import "server-only";
import type { MembershipRole, ProfileKind } from "@/generated/prisma/client";
import { getPrisma } from "@/server/db/client";
import { AppError } from "@/server/errors";
import type { AuthenticatedUser } from "./principal";

const constructionToken = Symbol("ActorContext");

// デモの訪問者として切り替えられる人物。範囲はサーバーのコードで固定する（DB の CHECK 制約と同じ）。
export const switchableDemoPersonaKeys = ["admin", "member-a"] as const;
export type SwitchableDemoPersonaKey = (typeof switchableDemoPersonaKeys)[number];

export type ActorPrincipal = {
  // Supabase Auth の利用者 ID。
  authUserId: string;
  // REGULAR（通常の利用者）か DEMO_VISITOR（デモの訪問者）。DEMO_PERSONA はログインしない。
  kind: Extract<ProfileKind, "REGULAR" | "DEMO_VISITOR">;
};

type ActorFields = {
  principal: ActorPrincipal;
  profileId: string;
  membershipId: string;
  organizationId: string;
  role: MembershipRole;
  personaKey: string | null;
};

export class ActorContext {
  readonly principal: ActorPrincipal;
  // ここから下は、操作する人物（acting）。
  readonly profileId: string;
  readonly membershipId: string;
  readonly organizationId: string;
  readonly role: MembershipRole;
  // デモの人物の識別子（admin / member-a）。通常の利用者では null。
  readonly personaKey: string | null;

  constructor(token: symbol, fields: ActorFields) {
    if (token !== constructionToken) {
      throw new Error("ActorContext は resolveActor でだけ作れます。");
    }
    this.principal = Object.freeze({ ...fields.principal });
    this.profileId = fields.profileId;
    this.membershipId = fields.membershipId;
    this.organizationId = fields.organizationId;
    this.role = fields.role;
    this.personaKey = fields.personaKey;
  }

  get isDemo(): boolean {
    return this.principal.kind === "DEMO_VISITOR";
  }
}

// デモでは使えない処理の最初に呼ぶ。API のミドルウェア（withActor）でも拒否しているが、
// 画面（Server Components）から usecase を直接呼ぶ経路もあるので、usecase の側でも確かめる。
export const rejectDemoActor = (actor: ActorContext): void => {
  if (actor.isDemo) {
    throw new AppError("DEMO_NOT_ALLOWED", "この操作はデモでは使えません。");
  }
};

// デモの訪問者だけが使う処理（人物の切り替えなど）の最初に呼ぶ。通常の利用者には 403。
export const rejectNonDemoActor = (actor: ActorContext): void => {
  if (!actor.isDemo) {
    throw new AppError("FORBIDDEN", "この操作はデモでだけ使えます。");
  }
};

const demoExpired = (): AppError =>
  new AppError("DEMO_EXPIRED", "デモの利用期限が終了しました。新しいデモを始められます。");

// デモの訪問者の操作する人物を、リクエストのたびに DB から決める（docs/demo-design.md の「人物の決め方」）。
// クライアントから組織 ID や所属 ID を受け取る経路はない。
const resolveDemoActor = async (user: AuthenticatedUser, now: Date): Promise<ActorContext> => {
  const prisma = getPrisma();
  // (1) 利用者 ID からデモのセッションを引く。ない場合は、期限切れで削除された後とみなす。
  const session = await prisma.demoSession.findUnique({
    where: { authUserId: user.userId },
    select: { organizationId: true, activePersonaKey: true, expiresAt: true },
  });
  if (!session) {
    throw demoExpired();
  }
  // (4) 有効期限。期限を過ぎたら、削除処理を待たずにすぐ拒否する。
  if (session.expiresAt.getTime() <= now.getTime()) {
    throw demoExpired();
  }
  // (2) デモ組織と人物の識別子から、所属を引き直す（リセットで人物を作り直しても、識別子は変わらない）。
  const membership = await prisma.membership.findUnique({
    where: {
      organizationId_demoPersonaKey: {
        organizationId: session.organizationId,
        demoPersonaKey: session.activePersonaKey,
      },
    },
    select: {
      id: true,
      profileId: true,
      organizationId: true,
      role: true,
      status: true,
      demoPersonaKey: true,
      profileKind: true,
      organizationKind: true,
    },
  });
  // (3) 組織の種類が DEMO で、所属が人物用であること。DB の制約でも保証しているが、ここでも確かめる。
  if (
    !membership ||
    membership.status !== "ACTIVE" ||
    membership.organizationKind !== "DEMO" ||
    membership.profileKind !== "DEMO_PERSONA" ||
    membership.demoPersonaKey === null
  ) {
    // デモの作り直しの途中などで人物が見つからない。訪問者からは期限切れと同じに見せ、新しいデモを始めてもらう。
    throw demoExpired();
  }
  return new ActorContext(constructionToken, {
    principal: { authUserId: user.userId, kind: "DEMO_VISITOR" },
    profileId: membership.profileId,
    membershipId: membership.id,
    organizationId: membership.organizationId,
    role: membership.role,
    personaKey: membership.demoPersonaKey,
  });
};

// 最後に使った日時を更新する間隔。リクエストのたびに書き込まないよう、前の更新から 1 時間たったときだけ書く。
const LAST_ACTIVE_INTERVAL_MS = 60 * 60 * 1000;

// 最後に使った日時（profiles.last_active_at）を更新する。公開デモで、使われなくなった組織とアカウントを
// 消す基準になる（supabase/account-operations.sql の purge_expired_data）。
// 所属が無効な人も、画面を開いていれば使っているとみなして更新する（所属の判定の前に呼ぶ）。
// 同時のリクエストで 2 回書いても結果は同じなので、条件つきの UPDATE にとどめる。失敗しても画面は止めない。
const touchLastActive = async (profileId: string, lastActiveAt: Date, now: Date): Promise<void> => {
  if (now.getTime() - lastActiveAt.getTime() < LAST_ACTIVE_INTERVAL_MS) {
    return;
  }
  await getPrisma()
    .profile.updateMany({
      where: { id: profileId, kind: "REGULAR", lastActiveAt: { lt: new Date(now.getTime() - LAST_ACTIVE_INTERVAL_MS) } },
      data: { lastActiveAt: now },
    })
    .catch(() => undefined);
};

// ログイン済みの利用者の、有効な所属を DB で確かめる。
// 所属がない場合と、無効化された所属しかない場合は拒否する。
// デモの訪問者（匿名の利用者、または区分 DEMO_VISITOR の Profile がある利用者）は、デモのセッションから人物を決める。
export const resolveActor = async (user: AuthenticatedUser, now: Date = new Date()): Promise<ActorContext> => {
  const profile = await getPrisma().profile.findUnique({
    where: { id: user.userId },
    select: {
      kind: true,
      lastActiveAt: true,
      membership: { select: { id: true, organizationId: true, role: true, status: true } },
    },
  });

  // 匿名から通常の利用者に変わっていても（is_anonymous が偽でも）、DEMO_VISITOR の Profile が残っていればデモとして扱う。
  if (user.isAnonymous || profile?.kind === "DEMO_VISITOR") {
    return resolveDemoActor(user, now);
  }
  // 架空の人物の ID でログインすることはない（Supabase Auth に利用者がいない）。念のため拒否する。
  if (profile?.kind === "DEMO_PERSONA") {
    throw new AppError("UNAUTHENTICATED", "ログインしてください。");
  }

  if (profile?.kind === "REGULAR") {
    await touchLastActive(user.userId, profile.lastActiveAt, now);
  }

  const membership = profile?.membership;
  if (!membership) {
    throw new AppError("NO_MEMBERSHIP", "組織に所属していません。");
  }
  if (membership.status !== "ACTIVE") {
    throw new AppError("MEMBERSHIP_DISABLED", "この組織での利用は停止されています。");
  }

  return new ActorContext(constructionToken, {
    principal: { authUserId: user.userId, kind: "REGULAR" },
    profileId: user.userId,
    membershipId: membership.id,
    organizationId: membership.organizationId,
    role: membership.role,
    personaKey: null,
  });
};
