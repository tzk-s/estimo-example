// 予算・見積もり・実績の比較（docs/requirements.md の「比較の規則」）。DB を使わない純粋な関数。
// 集計値は保存せず、読み出すたびにこの関数で計算する。
//
// 比較は 2 種類あり、それぞれに「比べられる作業単位」の条件がある。
// - 予算と見積もり（着手前の相談材料）：予算があり、担当者全員の見積もりがそろっている作業単位。
// - 見積もりと実績（振り返りの材料）：担当者全員の見積もりがそろっていて、完了した作業単位。
//   進行中の作業単位は、実績がまだ増えるので比べない（docs/demo-design.md の期待値「完了済みの ⑤ だけで比べる」）。
//   完了していても実績が 0 分の作業単位は、実績の付け忘れとみなして比べない（差が実際より小さく見えないように）。
//   画面では「実績未登録」として件数を出し、入力を促す。
// 予算の合計は、比べられるかどうかにかかわらず、予算を設定した作業単位すべての合計も別に出す（比べた分と混ぜない）。
// 予算の消化率（実績 ÷ 予算）は出さない（docs/requirements.md の「比較の規則」）。
// 取消した作業単位は、どちらの比較からも外し、外した件数を数える。

export type Scope = "ORIGINAL" | "ADDITIONAL";
export type Status = "TODO" | "IN_PROGRESS" | "DONE" | "CANCELED";

export type AssigneeEstimate = {
  membershipId: string;
  // 記録がなければ null（未入力）。0 分は記録として扱う。
  initialMinutes: number | null;
  currentMinutes: number | null;
};

export type TaskFacts = {
  taskId: string;
  title: string;
  scope: Scope;
  status: Status;
  // 現在の予算。記録がなければ null（未入力）。
  budgetMinutes: number | null;
  // 現在の担当者ごとの見積もり。担当を外れた人の見積もりは含めない。
  estimates: AssigneeEstimate[];
  // 削除していない実績の合計。
  actualMinutes: number;
};

// 担当者全員の見積もりがそろっているか。担当者がいなければ未入力（NONE）。
export type EstimateState = "COMPLETE" | "PARTIAL" | "NONE";

export type TaskVariance = {
  taskId: string;
  title: string;
  scope: Scope;
  status: Status;
  budgetMinutes: number | null;
  estimateState: EstimateState;
  // 担当者全員の合計。そろっていなければ null（「一部未入力」の作業単位の差は計算しない）。
  initialEstimateMinutes: number | null;
  currentEstimateMinutes: number | null;
  actualMinutes: number;
  // 現在の見積もり − 現在の予算。予算と見積もりの両方がそろったときだけ。
  estimateMinusBudget: number | null;
  // 実績 − 見積もり（当初・現在）。見積もりがそろい、完了したときだけ。
  actualMinusInitialEstimate: number | null;
  actualMinusCurrentEstimate: number | null;
};

// 比べなかった作業単位の件数と理由。1 件が複数の理由に当たるときは、上から順に最初の理由で数える。
export type BudgetEstimateExclusions = { budgetMissing: number; estimatePartial: number; estimateMissing: number };
export type EstimateActualExclusions = {
  estimatePartial: number;
  estimateMissing: number;
  notDone: number;
  // 完了しているが、実績が 0 分（付け忘れとみなす）。
  actualMissing: number;
};

export type BudgetVsEstimate = {
  comparedTasks: number;
  budgetMinutes: number;
  currentEstimateMinutes: number;
  estimateMinusBudget: number;
  excludedTasks: number;
  excluded: BudgetEstimateExclusions;
};

export type EstimateVsActual = {
  comparedTasks: number;
  initialEstimateMinutes: number;
  currentEstimateMinutes: number;
  actualMinutes: number;
  actualMinusInitialEstimate: number;
  actualMinusCurrentEstimate: number;
  excludedTasks: number;
  excluded: EstimateActualExclusions;
};

export type SectionVariance = {
  // 取消を除いた作業単位の件数。
  taskCount: number;
  // 予算を設定した作業単位（取消を除く）の件数と、その予算の合計。比べられるかどうかは問わない。
  budgetTotal: { budgetedTasks: number; budgetMinutes: number };
  // 取消した作業単位の件数（比較から外した）。
  canceledTasks: number;
  budgetVsEstimate: BudgetVsEstimate;
  estimateVsActual: EstimateVsActual;
};

export type ProjectVariance = {
  tasks: TaskVariance[];
  original: SectionVariance;
  additional: SectionVariance;
  total: SectionVariance;
};

const sumOf = (values: number[]): number => values.reduce((total, value) => total + value, 0);

export const estimateStateOf = (estimates: AssigneeEstimate[]): EstimateState => {
  const entered = estimates.filter((estimate) => estimate.currentMinutes !== null).length;
  if (estimates.length === 0 || entered === 0) {
    return "NONE";
  }
  return entered === estimates.length ? "COMPLETE" : "PARTIAL";
};

export const taskVarianceOf = (task: TaskFacts): TaskVariance => {
  const estimateState = estimateStateOf(task.estimates);
  const complete = estimateState === "COMPLETE";
  const initialEstimateMinutes = complete ? sumOf(task.estimates.map((estimate) => estimate.initialMinutes ?? 0)) : null;
  const currentEstimateMinutes = complete ? sumOf(task.estimates.map((estimate) => estimate.currentMinutes ?? 0)) : null;
  // 実績が 0 分の完了は、付け忘れとみなして差を出さない。
  const done = task.status === "DONE" && task.actualMinutes > 0;
  return {
    taskId: task.taskId,
    title: task.title,
    scope: task.scope,
    status: task.status,
    budgetMinutes: task.budgetMinutes,
    estimateState,
    initialEstimateMinutes,
    currentEstimateMinutes,
    actualMinutes: task.actualMinutes,
    estimateMinusBudget:
      currentEstimateMinutes !== null && task.budgetMinutes !== null && task.status !== "CANCELED"
        ? currentEstimateMinutes - task.budgetMinutes
        : null,
    actualMinusInitialEstimate: initialEstimateMinutes !== null && done ? task.actualMinutes - initialEstimateMinutes : null,
    actualMinusCurrentEstimate: currentEstimateMinutes !== null && done ? task.actualMinutes - currentEstimateMinutes : null,
  };
};

const sectionOf = (tasks: TaskVariance[]): SectionVariance => {
  const active = tasks.filter((task) => task.status !== "CANCELED");

  const budgetExcluded: BudgetEstimateExclusions = { budgetMissing: 0, estimatePartial: 0, estimateMissing: 0 };
  const budgetCompared: TaskVariance[] = [];
  for (const task of active) {
    if (task.budgetMinutes === null) {
      budgetExcluded.budgetMissing += 1;
    } else if (task.estimateState === "PARTIAL") {
      budgetExcluded.estimatePartial += 1;
    } else if (task.estimateState === "NONE") {
      budgetExcluded.estimateMissing += 1;
    } else {
      budgetCompared.push(task);
    }
  }

  const actualExcluded: EstimateActualExclusions = { estimatePartial: 0, estimateMissing: 0, notDone: 0, actualMissing: 0 };
  const actualCompared: TaskVariance[] = [];
  for (const task of active) {
    if (task.estimateState === "PARTIAL") {
      actualExcluded.estimatePartial += 1;
    } else if (task.estimateState === "NONE") {
      actualExcluded.estimateMissing += 1;
    } else if (task.status !== "DONE") {
      actualExcluded.notDone += 1;
    } else if (task.actualMinutes === 0) {
      actualExcluded.actualMissing += 1;
    } else {
      actualCompared.push(task);
    }
  }

  const budgeted = active.filter((task) => task.budgetMinutes !== null);
  const budgetMinutes = sumOf(budgetCompared.map((task) => task.budgetMinutes ?? 0));
  const budgetEstimate = sumOf(budgetCompared.map((task) => task.currentEstimateMinutes ?? 0));
  const initialEstimate = sumOf(actualCompared.map((task) => task.initialEstimateMinutes ?? 0));
  const currentEstimate = sumOf(actualCompared.map((task) => task.currentEstimateMinutes ?? 0));
  const actual = sumOf(actualCompared.map((task) => task.actualMinutes));

  return {
    taskCount: active.length,
    canceledTasks: tasks.length - active.length,
    budgetTotal: {
      budgetedTasks: budgeted.length,
      budgetMinutes: sumOf(budgeted.map((task) => task.budgetMinutes ?? 0)),
    },
    budgetVsEstimate: {
      comparedTasks: budgetCompared.length,
      budgetMinutes,
      currentEstimateMinutes: budgetEstimate,
      estimateMinusBudget: budgetEstimate - budgetMinutes,
      excludedTasks: active.length - budgetCompared.length,
      excluded: budgetExcluded,
    },
    estimateVsActual: {
      comparedTasks: actualCompared.length,
      initialEstimateMinutes: initialEstimate,
      currentEstimateMinutes: currentEstimate,
      actualMinutes: actual,
      actualMinusInitialEstimate: actual - initialEstimate,
      actualMinusCurrentEstimate: actual - currentEstimate,
      excludedTasks: active.length - actualCompared.length,
      excluded: actualExcluded,
    },
  };
};

// 案件の比較。「当初範囲」「追加作業」「合計」の 3 つに分けて集計する。
export const projectVarianceOf = (tasks: TaskFacts[]): ProjectVariance => {
  const variances = tasks.map(taskVarianceOf);
  return {
    tasks: variances,
    original: sectionOf(variances.filter((task) => task.scope === "ORIGINAL")),
    additional: sectionOf(variances.filter((task) => task.scope === "ADDITIONAL")),
    total: sectionOf(variances),
  };
};
