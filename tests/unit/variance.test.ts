// 予算・見積もり・実績の比較のテスト。DB を使わない。
// 期待値は docs/demo-design.md の「比較画面に表示される値」と同じにする。
import { describe, expect, it } from "vitest";
import { projectVarianceOf, taskVarianceOf, type AssigneeEstimate, type TaskFacts } from "@/server/domain/variance";

const h = (hours: number): number => Math.round(hours * 60);

const estimate = (membershipId: string, initial: number | null, current: number | null = initial): AssigneeEstimate => ({
  membershipId,
  initialMinutes: initial,
  currentMinutes: current,
});

const task = (facts: Partial<TaskFacts> & Pick<TaskFacts, "taskId">): TaskFacts => ({
  title: facts.taskId,
  scope: "ORIGINAL",
  status: "TODO",
  budgetMinutes: null,
  estimates: [],
  actualMinutes: 0,
  ...facts,
});

// 案件 A「架空コーポレートサイト改修」（docs/demo-design.md）。
const demoProjectA: TaskFacts[] = [
  task({ taskId: "①", status: "DONE", budgetMinutes: h(8), estimates: [estimate("a", h(12))], actualMinutes: h(14) }),
  task({
    taskId: "②",
    status: "DONE",
    budgetMinutes: h(6),
    estimates: [estimate("a", h(5), h(7))],
    actualMinutes: h(7.5),
  }),
  task({
    taskId: "③",
    status: "IN_PROGRESS",
    budgetMinutes: h(4),
    estimates: [estimate("a", h(3)), estimate("b", null)],
    actualMinutes: h(1.5),
  }),
  task({ taskId: "④", status: "TODO", budgetMinutes: h(3), estimates: [estimate("a", null)] }),
  task({
    taskId: "⑤",
    scope: "ADDITIONAL",
    status: "DONE",
    budgetMinutes: h(4),
    estimates: [estimate("a", h(5))],
    actualMinutes: h(6),
  }),
  task({
    taskId: "⑥",
    scope: "ADDITIONAL",
    status: "IN_PROGRESS",
    budgetMinutes: h(6),
    estimates: [estimate("b", h(6))],
    actualMinutes: h(2),
  }),
  // 予算も見積もりもまだない追加作業。
  task({ taskId: "⑦", scope: "ADDITIONAL", status: "TODO", estimates: [estimate("a", null)] }),
];

describe("案件の比較（デモの期待値）", () => {
  const variance = projectVarianceOf(demoProjectA);

  it("当初範囲：比べられるのは ①② の 2 件。③（一部未入力）と ④（未入力）を除外した件数を出す", () => {
    expect(variance.original.budgetVsEstimate).toEqual({
      comparedTasks: 2,
      budgetMinutes: h(14),
      currentEstimateMinutes: h(19),
      estimateMinusBudget: h(5),
      excludedTasks: 2,
      excluded: { budgetMissing: 0, estimatePartial: 1, estimateMissing: 1 },
    });
    expect(variance.original.estimateVsActual).toEqual({
      comparedTasks: 2,
      initialEstimateMinutes: h(17),
      currentEstimateMinutes: h(19),
      actualMinutes: h(21.5),
      actualMinusInitialEstimate: h(4.5),
      actualMinusCurrentEstimate: h(2.5),
      excludedTasks: 2,
      excluded: { estimatePartial: 1, estimateMissing: 1, notDone: 0, actualMissing: 0 },
    });
  });

  it("追加作業：予算 10:00、見積もり 11:00（⑦ は予算未設定で除外）。見積もりと実績は完了済みの ⑤ だけで 5:00 と 6:00", () => {
    expect(variance.additional.budgetVsEstimate).toMatchObject({
      comparedTasks: 2,
      budgetMinutes: h(10),
      currentEstimateMinutes: h(11),
      estimateMinusBudget: h(1),
      excludedTasks: 1,
      excluded: { budgetMissing: 1, estimatePartial: 0, estimateMissing: 0 },
    });
    expect(variance.additional.estimateVsActual).toMatchObject({
      comparedTasks: 1,
      currentEstimateMinutes: h(5),
      actualMinutes: h(6),
      excluded: { estimatePartial: 0, estimateMissing: 1, notDone: 1, actualMissing: 0 },
    });
  });

  it("合計：当初範囲と追加作業を合わせた値", () => {
    expect(variance.total.taskCount).toBe(7);
    expect(variance.total.budgetVsEstimate).toMatchObject({
      comparedTasks: 4,
      budgetMinutes: h(24),
      currentEstimateMinutes: h(30),
    });
    expect(variance.total.estimateVsActual).toMatchObject({
      comparedTasks: 3,
      initialEstimateMinutes: h(22),
      currentEstimateMinutes: h(24),
      actualMinutes: h(27.5),
    });
  });

  it("予算の合計：比べられるかどうかにかかわらず、予算を設定した作業単位すべて（①〜⑥ の 31:00。⑦ は未設定）", () => {
    expect(variance.original.budgetTotal).toEqual({ budgetedTasks: 4, budgetMinutes: h(21) });
    expect(variance.additional.budgetTotal).toEqual({ budgetedTasks: 2, budgetMinutes: h(10) });
    expect(variance.total.budgetTotal).toEqual({ budgetedTasks: 6, budgetMinutes: h(31) });
  });

  it("作業単位ごとの差：一部未入力の ③ は差を計算せず、進行中の ⑥ は見積もりと実績の差を出さない", () => {
    const byId = new Map(variance.tasks.map((found) => [found.taskId, found]));
    expect(byId.get("②")).toMatchObject({
      estimateState: "COMPLETE",
      initialEstimateMinutes: h(5),
      currentEstimateMinutes: h(7),
      estimateMinusBudget: h(1),
      actualMinusInitialEstimate: h(2.5),
      actualMinusCurrentEstimate: h(0.5),
    });
    expect(byId.get("③")).toMatchObject({
      estimateState: "PARTIAL",
      currentEstimateMinutes: null,
      estimateMinusBudget: null,
      actualMinusCurrentEstimate: null,
    });
    expect(byId.get("④")?.estimateState).toBe("NONE");
    expect(byId.get("⑥")).toMatchObject({ estimateMinusBudget: 0, actualMinusCurrentEstimate: null });
  });
});

describe("未入力・0 分・追加作業・削除・取消", () => {
  it("0 分の予算・見積もりは入力済みとして比べ、未入力（記録なし）とは区別する", () => {
    const variance = projectVarianceOf([
      task({ taskId: "0 分", status: "DONE", budgetMinutes: 0, estimates: [estimate("a", 0)], actualMinutes: 30 }),
      task({ taskId: "未入力", status: "DONE", budgetMinutes: null, estimates: [estimate("a", null)] }),
    ]);
    expect(variance.original.budgetVsEstimate).toMatchObject({
      comparedTasks: 1,
      budgetMinutes: 0,
      currentEstimateMinutes: 0,
      excluded: { budgetMissing: 1 },
    });
    expect(variance.original.estimateVsActual).toMatchObject({
      comparedTasks: 1,
      actualMinutes: 30,
      actualMinusCurrentEstimate: 30,
    });
  });

  it("担当者がいない作業単位は、見積もり未入力として除外する", () => {
    expect(taskVarianceOf(task({ taskId: "担当なし", budgetMinutes: 60 })).estimateState).toBe("NONE");
  });

  it("複数人の担当は、全員の見積もりの合計で比べる", () => {
    const variance = taskVarianceOf(
      task({
        taskId: "2 人",
        status: "DONE",
        budgetMinutes: 120,
        estimates: [estimate("a", 60, 90), estimate("b", 30)],
        actualMinutes: 150,
      }),
    );
    expect(variance).toMatchObject({
      initialEstimateMinutes: 90,
      currentEstimateMinutes: 120,
      estimateMinusBudget: 0,
      actualMinusCurrentEstimate: 30,
    });
  });

  it("追加作業を登録しても、当初範囲の値は変わらない", () => {
    const base = [task({ taskId: "当初", status: "DONE", budgetMinutes: 60, estimates: [estimate("a", 60)], actualMinutes: 90 })];
    const withAdditional = [
      ...base,
      task({ taskId: "追加", scope: "ADDITIONAL", status: "DONE", budgetMinutes: 30, estimates: [estimate("a", 40)], actualMinutes: 50 }),
    ];
    expect(projectVarianceOf(withAdditional).original).toEqual(projectVarianceOf(base).original);
    expect(projectVarianceOf(withAdditional).total.estimateVsActual.actualMinutes).toBe(140);
  });

  it("取消した作業単位は、どちらの比較からも外し、件数を数える", () => {
    const variance = projectVarianceOf([
      task({ taskId: "有効", status: "DONE", budgetMinutes: 60, estimates: [estimate("a", 60)], actualMinutes: 60 }),
      task({ taskId: "取消", status: "CANCELED", budgetMinutes: 600, estimates: [estimate("a", 600)], actualMinutes: 30 }),
    ]);
    expect(variance.original).toMatchObject({
      taskCount: 1,
      canceledTasks: 1,
      budgetVsEstimate: { comparedTasks: 1, budgetMinutes: 60, excludedTasks: 0 },
      estimateVsActual: { comparedTasks: 1, actualMinutes: 60, excludedTasks: 0 },
    });
    expect(variance.tasks.find((found) => found.taskId === "取消")?.estimateMinusBudget).toBeNull();
  });

  it("完了していても実績が 0 分の作業単位は、見積もりと実績の比較から外し「実績未登録」として数える", () => {
    const variance = projectVarianceOf([
      task({ taskId: "記録あり", status: "DONE", budgetMinutes: 60, estimates: [estimate("a", 60)], actualMinutes: 90 }),
      task({ taskId: "付け忘れ", status: "DONE", budgetMinutes: 120, estimates: [estimate("a", 120)], actualMinutes: 0 }),
    ]);
    expect(variance.original.estimateVsActual).toEqual({
      comparedTasks: 1,
      initialEstimateMinutes: 60,
      currentEstimateMinutes: 60,
      actualMinutes: 90,
      actualMinusInitialEstimate: 30,
      actualMinusCurrentEstimate: 30,
      excludedTasks: 1,
      excluded: { estimatePartial: 0, estimateMissing: 0, notDone: 0, actualMissing: 1 },
    });
    // 予算と見積もりの比較には、そのまま入れる（実績を使わないため）。
    expect(variance.original.budgetVsEstimate.comparedTasks).toBe(2);
    expect(variance.tasks.find((found) => found.taskId === "付け忘れ")).toMatchObject({
      actualMinusInitialEstimate: null,
      actualMinusCurrentEstimate: null,
      estimateMinusBudget: 0,
    });
  });

  it("比べられる作業単位がなければ、合計は 0 で、比べた件数も 0", () => {
    expect(projectVarianceOf([]).total.budgetVsEstimate).toMatchObject({ comparedTasks: 0, estimateMinusBudget: 0 });
  });
});
