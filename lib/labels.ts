// 画面に出す区分の名前。画面のあちこちで同じ言葉を使う。
export const roleLabel = { ADMIN: "管理者", MEMBER: "メンバー" } as const;
export const memberStatusLabel = { ACTIVE: "有効", DISABLED: "無効" } as const;
export const projectStatusLabel = { ACTIVE: "進行中", ARCHIVED: "アーカイブ済み" } as const;
export const taskStatusLabel = { TODO: "未着手", IN_PROGRESS: "進行中", DONE: "完了", CANCELED: "取消" } as const;
export const scopeLabel = { ORIGINAL: "当初範囲", ADDITIONAL: "追加作業" } as const;
export const revisionReasonLabel = {
  SCOPE_CHANGE: "作業範囲の変更",
  NEW_INFORMATION: "調査や着手で分かったこと",
  INPUT_ERROR: "入力誤り",
  OTHER: "その他",
} as const;
export const revisionPhaseLabel = { BEFORE_START: "着手前の改訂", AFTER_START: "着手後の改訂" } as const;
export const activityTypeLabel = {
  IMPLEMENTATION: "実装",
  RESEARCH: "調査",
  LEARNING: "学習",
  REVIEW: "レビュー",
  REWORK: "手戻り",
  MEETING: "打合せ",
  OTHER: "その他",
} as const;
export const reflectionTypeLabel = { ESTIMATE_ACTUAL: "見積もりと実績の差", BUDGET_ESTIMATE: "予算と見積もりの差" } as const;
export const reflectionReasonLabel = {
  SCOPE_CHANGE: "作業範囲の変更",
  NEW_INFORMATION: "着手後に分かったこと",
  RESEARCH_LEARNING: "調査や学習",
  REWORK: "手戻り",
  MISSED_WORK: "見積もりの漏れ",
  INTERRUPTION: "割り込みや待ち",
  OTHER: "その他",
} as const;

export const contactCategoryLabel = {
  PRIVACY_REQUEST: "個人情報に関する依頼",
  SECURITY: "セキュリティ上の問題",
  ABUSE: "不正利用の報告",
  OTHER: "その他",
} as const;

// お問い合わせの種類の補足。ラベルの下に常に出す（選んでも変わらない）。
export const contactCategoryHint: Partial<Record<keyof typeof contactCategoryLabel, string>> = {
  PRIVACY_REQUEST: "開示・訂正・削除・利用停止など",
};

export const consultDecisionLabel = {
  REDUCE_SCOPE: "範囲を減らす",
  EXTEND_DEADLINE: "期限を延ばす",
  ADD_SUPPORT: "人を足す・支援を受ける",
  REVISE_BUDGET: "予算を見直す",
  PROCEED_AS_IS: "このまま進める",
  OTHER: "その他",
} as const;

// 選択肢の一覧（表示の順を決める）。
const optionsOf = <K extends string>(labels: Record<K, string>, keys: readonly K[]): { value: K; label: string }[] =>
  keys.map((value) => ({ value, label: labels[value] }));

export const roleOptions = optionsOf(roleLabel, ["MEMBER", "ADMIN"]);
export const taskStatusOptions = optionsOf(taskStatusLabel, ["TODO", "IN_PROGRESS", "DONE", "CANCELED"]);
// 作業単位を追加するときの状態（取消は、追加した後に変える）。
export const initialTaskStatusOptions = optionsOf(taskStatusLabel, ["TODO", "IN_PROGRESS", "DONE"]);
export const scopeOptions = optionsOf(scopeLabel, ["ORIGINAL", "ADDITIONAL"]);
export const revisionReasonOptions = optionsOf(revisionReasonLabel, ["SCOPE_CHANGE", "NEW_INFORMATION", "INPUT_ERROR", "OTHER"]);
export const activityTypeOptions = optionsOf(activityTypeLabel, [
  "IMPLEMENTATION",
  "RESEARCH",
  "LEARNING",
  "REVIEW",
  "REWORK",
  "MEETING",
  "OTHER",
]);
export const consultDecisionOptions = optionsOf(consultDecisionLabel, [
  "REDUCE_SCOPE",
  "EXTEND_DEADLINE",
  "ADD_SUPPORT",
  "REVISE_BUDGET",
  "PROCEED_AS_IS",
  "OTHER",
]);
export const reflectionReasonOptions = optionsOf(reflectionReasonLabel, [
  "SCOPE_CHANGE",
  "NEW_INFORMATION",
  "RESEARCH_LEARNING",
  "REWORK",
  "MISSED_WORK",
  "INTERRUPTION",
  "OTHER",
]);
