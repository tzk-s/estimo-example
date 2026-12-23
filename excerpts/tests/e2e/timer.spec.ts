// タイマーの画面（docs/requirements.md の「タイマー」）。シードのメンバー A で、開始・停止・破棄と、
// 別の画面で切り替えられたとき（409 TIMER_CHANGED）に最新の状態を読み直すことを確かめる。
// 事前に `npm run db:seed` を実行しておく（CI の e2e ジョブでは実行してから動かす）。
import { expect, test, type Page } from "@playwright/test";

// prisma/seed.ts の SEED_PASSWORD と同じ、ローカル専用のパスワード。
const SEED_PASSWORD = "local-seed-password";
const TASK_TITLE = "お知らせ一覧の追加";

const logIn = async (page: Page, email: string): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(/\/$/);
};

const timerBar = (page: Page) => page.getByRole("region", { name: "動いているタイマー" });

test("ホームから開始し、画面の上の表示から止められる（1 分未満は保存しない）", async ({ page }) => {
  await logIn(page, "member-a@example.com");
  await page.getByRole("button", { name: `${TASK_TITLE}：タイマー開始` }).click();
  await expect(timerBar(page).getByRole("link", { name: TASK_TITLE })).toBeVisible();
  await expect(page.getByRole("status")).toContainText(`「${TASK_TITLE}」のタイマーを開始しました。`);

  // 別の画面に移っても、上に残る。
  await page.getByRole("link", { name: TASK_TITLE }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: TASK_TITLE })).toBeVisible();
  await expect(timerBar(page)).toBeVisible();

  await timerBar(page).getByRole("button", { name: "停止して保存" }).click();
  await expect(page.getByRole("status")).toContainText("1 分未満だったため、実績は保存せずにタイマーを止めました。");
  await expect(timerBar(page)).toHaveCount(0);
});

test("作業単位の画面から開始し、保存せずに破棄できる", async ({ page }) => {
  await logIn(page, "member-a@example.com");
  await page.getByRole("link", { name: TASK_TITLE }).first().click();
  await page.getByText("タイマーを開始する", { exact: true }).click();
  const form = page.getByRole("form", { name: "タイマーの開始" });
  await form.getByLabel("作業種別").selectOption("RESEARCH");
  await form.getByRole("button", { name: "タイマーを開始する" }).click();
  await expect(timerBar(page)).toContainText("調査");

  await timerBar(page).getByRole("button", { name: "詳細" }).click();
  await timerBar(page).getByRole("button", { name: "保存せずに破棄する" }).click();
  await timerBar(page).getByRole("button", { name: "破棄する", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(`「${TASK_TITLE}」のタイマーを破棄しました`);
  await expect(timerBar(page)).toHaveCount(0);
});

test("別の画面でタイマーが替わっていたら、止めずに最新の状態を表示する", async ({ page }) => {
  await logIn(page, "member-a@example.com");
  await page.getByRole("button", { name: `${TASK_TITLE}：タイマー開始` }).click();
  await expect(timerBar(page)).toBeVisible();

  // 別のタブで、いったん破棄して開始し直した（この画面は前のタイマーを表示したまま）。
  const replaced = await page.evaluate(async () => {
    const before = await (await fetch("/api/me/timer")).json();
    const headers = { "Content-Type": "application/json" };
    await fetch(`/api/me/timer?timerId=${before.timer.timerId}`, { method: "DELETE" });
    const started = await fetch(`/api/tasks/${before.timer.taskId}/timer`, {
      method: "POST",
      headers,
      body: JSON.stringify({ activityType: "MEETING", currentTimerId: null }),
    });
    return started.status;
  });
  expect(replaced).toBe(201);

  await timerBar(page).getByRole("button", { name: "停止して保存" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "別の画面で切り替えられています" })).toBeVisible();
  // 新しいタイマー（打合せ）を表示し、止めてはいない。
  await expect(timerBar(page)).toContainText("打合せ");

  // 後片付け：新しいタイマーを止める。
  await timerBar(page).getByRole("button", { name: "停止して保存" }).click();
  await expect(timerBar(page)).toHaveCount(0);
});
