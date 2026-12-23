// 週のカレンダー（docs/requirements.md の「週のカレンダー」）。シードの実績とタイマーで、表示と週の移動を確かめる。
// 事前に `npm run db:seed` を実行しておく（CI の e2e ジョブでは実行してから動かす）。
import { expect, test, type Page } from "@playwright/test";

const SEED_PASSWORD = "local-seed-password";

const logIn = async (page: Page, email: string): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(/\/$/);
};

test("ホームから開き、時刻のない実績を日ごとの欄に、見積もりの残りを作業単位ごとに出す", async ({ page }) => {
  await logIn(page, "member-a@example.com");
  await page.getByRole("link", { name: "週のカレンダー" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "週のカレンダー" })).toBeVisible();

  // シードのメンバー A の実績は 2026-11-02（月）に 4 時間（手で入力。削除した 11/03 の分は出ない）。
  await page.goto("/calendar?week=2026-11-04");
  await expect(page.getByText("11月2日〜11月8日")).toBeVisible();
  await expect(page.getByText("週の合計 4:00")).toBeVisible();
  const monday = page.getByRole("list", { name: "2日（月）の時刻のない実績" });
  await expect(monday.getByRole("button", { name: /トップページのデザイン調整.*4:00/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "3日（火）の時刻のない実績" }).getByRole("button")).toHaveCount(0);

  const table = page.getByRole("region", { name: "作業単位ごとの実績と見積もりの残り" });
  const row = table.getByRole("row", { name: /トップページのデザイン調整/ });
  // 見積もり 12:00、実績の合計 4:00 → 残り 8:00。
  await expect(row.getByRole("cell")).toHaveText([/トップページのデザイン調整/, "4:00", "4:00", "12:00", "8:00"]);

  await page.getByRole("link", { name: "次の週 →" }).click();
  await expect(page.getByText("11月9日〜11月15日")).toBeVisible();
  await expect(page.getByText("この週の実績はまだありません。")).toBeVisible();
});

test("動いているタイマーを、今日の時刻の位置に計測中として出す", async ({ page }) => {
  // シードのメンバー B は、25 分前に開始したタイマーを持つ（日付の境目の前後で、前の日に置かれることがある）。
  await logIn(page, "member-b@example.com");
  await page.goto("/calendar");
  await expect(page.getByText("（今週）")).toBeVisible();
  await expect(page.getByRole("button", { name: /計測中：お知らせ一覧の追加/ }).first()).toBeAttached();
});

const dialog = (page: Page) => page.getByRole("dialog");

test("空いた時間をドラッグして実績を追加し、押して直し、削除できる", async ({ page }) => {
  await logIn(page, "member-a@example.com");
  // 実績のない過去の週（11 月 10 日の火曜）に入れる。
  await page.goto("/calendar?week=2026-11-10&day=2026-11-10");
  const area = page.getByTestId("drag-area-2026-11-10");
  await area.scrollIntoViewIfNeeded();
  const box = await area.boundingBox();
  if (!box) {
    throw new Error("時刻の欄が見つかりません。");
  }
  const x = box.x + box.width / 2;
  // 時刻の欄は 7 時から始まる（1 時間の高さと一番上の時刻は、欄の属性で受け取る）。
  const hourHeight = Number(await area.getAttribute("data-hour-height"));
  const fromHour = Number(await area.getAttribute("data-from-minute")) / 60;
  expect(fromHour).toBe(7);
  const at = (hour: number) => box.y + (hour - fromHour) * hourHeight;
  // 10:00 から 11:30 までドラッグする（15 分刻み）。
  await page.mouse.move(x, at(10) + 2);
  await page.mouse.down();
  await page.mouse.move(x, at(11), { steps: 5 });
  await page.mouse.move(x, at(11.5), { steps: 5 });
  await page.mouse.up();

  await expect(dialog(page).getByRole("heading", { name: "実績を追加する" })).toBeVisible();
  await expect(dialog(page).getByLabel("開始", { exact: true })).toHaveValue("10:00");
  await expect(dialog(page).getByLabel("終了", { exact: true })).toHaveValue("11:30");
  await expect(dialog(page).getByText("時間 1:30")).toBeVisible();
  await dialog(page).getByLabel("作業単位").selectOption({ label: "お知らせ一覧の追加（架空のコーポレートサイト改修）" });
  await dialog(page).getByRole("button", { name: "実績を追加する" }).click();
  await expect(dialog(page)).toBeHidden();

  const block = page.getByRole("button", { name: /お知らせ一覧の追加（架空のコーポレートサイト改修）10:00〜11:30/ });
  await expect(block).toBeVisible();
  await expect(page.getByText("週の合計 1:30")).toBeVisible();

  // 押して、終了を 12:00 に直す。
  await block.click();
  await expect(dialog(page).getByRole("heading", { name: "実績を修正する" })).toBeVisible();
  await dialog(page).getByLabel("終了", { exact: true }).fill("12:00");
  await dialog(page).getByRole("button", { name: "修正を保存する" }).click();
  await expect(dialog(page)).toBeHidden();
  const edited = page.getByRole("button", { name: /お知らせ一覧の追加（架空のコーポレートサイト改修）10:00〜12:00/ });
  await expect(edited).toBeVisible();
  await expect(page.getByText("週の合計 2:00")).toBeVisible();

  // 押して、削除する（2 回押して確定）。
  await edited.click();
  await dialog(page).getByRole("button", { name: "この実績を削除" }).click();
  await dialog(page).getByRole("button", { name: "削除を確定する" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByText("週の合計 0:00")).toBeVisible();
});

test("今より後に終わる実績は追加できない", async ({ page }) => {
  await logIn(page, "member-a@example.com");
  await page.goto("/calendar?week=2099-01-05");
  await page.getByRole("button", { name: "実績を追加" }).click();
  await dialog(page).getByRole("button", { name: "実績を追加する" }).click();
  await expect(dialog(page).getByText("終了時刻は、今より前にしてください。").first()).toBeVisible();
});

test("時刻のない実績を押すと、作業日と作業時間の修正欄を開く", async ({ page }) => {
  // 見るだけで保存はしない（シードの実績を変えると、ほかのテストの合計が変わるため）。
  await logIn(page, "member-a@example.com");
  await page.goto("/calendar?week=2026-11-04");
  const monday = page.getByRole("list", { name: "2日（月）の時刻のない実績" });
  await monday.getByRole("button", { name: /トップページのデザイン調整.*4:00/ }).click();
  await expect(dialog(page).getByRole("heading", { name: "実績を修正する" })).toBeVisible();
  await expect(dialog(page).getByLabel("作業時間")).toHaveValue("4:00");
  await expect(dialog(page).getByLabel("作業日")).toHaveValue("2026-11-02");
  await dialog(page).getByRole("button", { name: "閉じる" }).click();
  await expect(dialog(page)).toBeHidden();
});

test("カレンダーからタイマーを開始し、計測中のブロックを押して止められる", async ({ page }) => {
  await logIn(page, "member-a@example.com");
  await page.goto("/calendar");
  const form = page.getByRole("form", { name: "カレンダーからタイマーを開始" });
  await form.getByLabel("タイマーを開始する作業単位").selectOption({ label: "お知らせ一覧の追加（架空のコーポレートサイト改修）" });
  await form.getByRole("button", { name: "タイマーを開始" }).click();
  await expect(page.getByRole("status")).toContainText("「お知らせ一覧の追加」のタイマーを開始しました。");

  const running = page.getByRole("button", { name: /計測中：お知らせ一覧の追加/ }).first();
  await running.scrollIntoViewIfNeeded();
  await running.click();
  await page.getByRole("button", { name: "停止して保存" }).last().click();
  await expect(page.getByRole("status")).toContainText("1 分未満だったため、実績は保存せずにタイマーを止めました。");
  await expect(page.getByRole("button", { name: /計測中：/ })).toHaveCount(0);
});

test("予定を実績の横に出し、予定を押すと予定の時間で実績を追加する入力欄を開く", async ({ page }) => {
  // シードのメンバー A の予定：2026-11-02 10:00〜15:00「トップページのデザイン調整」（その日の実績は時刻なしなので、全部が不足）。
  await logIn(page, "member-a@example.com");
  await page.goto("/calendar?week=2026-11-04&day=2026-11-02");
  const plan = page.getByRole("button", { name: /予定：トップページのデザイン調整 10:00〜15:00/ });
  await expect(plan).toBeVisible();
  const gaps = page.getByRole("region", { name: "予定と実績のずれ" });
  await expect(gaps.getByRole("row", { name: /トップページのデザイン調整/ }).getByRole("cell").last()).toHaveText("5:00");

  await plan.click();
  await expect(dialog(page).getByText("予定「トップページのデザイン調整」の時間を初期値にしています。")).toBeVisible();
  await expect(dialog(page).getByLabel("開始", { exact: true })).toHaveValue("10:00");
  await expect(dialog(page).getByLabel("終了", { exact: true })).toHaveValue("15:00");
  await expect(dialog(page).getByLabel("作業単位")).toHaveValue(/.+/);
  await expect(dialog(page).getByLabel("作業単位").locator("option:checked")).toHaveText(/トップページのデザイン調整/);
  await dialog(page).getByRole("button", { name: "閉じる" }).click();
});
