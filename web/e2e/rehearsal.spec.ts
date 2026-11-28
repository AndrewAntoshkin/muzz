import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const ACTOR_SLUG = "vzmetnev";
const CASTING = "/castings/avgust-lead";
const sql = postgres(process.env.DATABASE_URL ?? "postgres://kadr:kadr@localhost:5432/kadr", { max: 1 });

async function setQuota(plan: string, used: number) {
  const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date()).slice(0, 7);
  await sql`insert into user_settings (owner_slug, plan, rehearsals_used, rehearsals_month)
    values (${ACTOR_SLUG}, ${plan}, ${used}, ${month})
    on conflict (owner_slug) do update set plan = ${plan}, rehearsals_used = ${used}, rehearsals_month = ${month}`;
}

async function usedNow() {
  const [row] = await sql`select rehearsals_used from user_settings where owner_slug = ${ACTOR_SLUG}`;
  return row?.rehearsals_used as number;
}

test.beforeEach(async ({ page }) => {
  await setQuota("pro", 0);
  const res = await page.request.post("/api/auth/demo");
  expect(res.ok()).toBeTruthy();
});

test.afterAll(async () => {
  await setQuota("pro", 0);
  await sql.end({ timeout: 1 });
});

async function openStudio(page: Page) {
  await page.goto(CASTING);
  await page.getByRole("button", { name: "Репетиция", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Репетиция" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function recordTake(page: Page, ms = 1800) {
  const dialog = page.getByRole("dialog", { name: "Репетиция" });
  const start = dialog.getByRole("button", { name: "Начать" });
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await start.click();
  await expect(dialog.getByRole("button", { name: "Стоп" })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(ms);
  await dialog.getByRole("button", { name: "Стоп" }).click();
  await expect(dialog.getByRole("button", { name: "Ещё дубль" })).toBeVisible({ timeout: 10_000 });
}

test("полный цикл: камера → отсчёт → запись → просмотр → ещё дубль; лимит списывается на сервере", async ({ page }) => {
  const dialog = await openStudio(page);
  await expect(dialog.getByText("ещё 10 из 10 в этом месяце")).toBeVisible();
  await expect(dialog.locator(".rehearsal__cues")).not.toBeEmpty();

  await recordTake(page);
  await expect(dialog.locator("video[controls]")).toBeVisible();
  await expect.poll(usedNow).toBe(1);
  await expect(dialog.getByText("ещё 9 из 10 в этом месяце")).toBeVisible();

  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: /^Сохранить/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^kadr-rehearsal-.*\.(webm|mp4)$/);

  await dialog.getByRole("button", { name: "Ещё дубль" }).click();
  await expect(dialog.getByRole("button", { name: "Начать" })).toBeEnabled();
});

test("слейт показывается во время записи", async ({ page }) => {
  const dialog = await openStudio(page);
  await expect(dialog.getByRole("button", { name: "Начать" })).toBeEnabled({ timeout: 15_000 });
  await dialog.getByRole("button", { name: "Начать" }).click();
  await expect(dialog.getByText("Слейт вслух")).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole("button", { name: "Стоп" }).click();
});

test("закрыть нельзя во время записи, Esc закрывает в остальное время", async ({ page }) => {
  await page.goto(CASTING);
  const overflowBefore = await page.evaluate(() => getComputedStyle(document.body).overflow);
  const dialog = await openStudio(page);
  await expect(dialog.getByRole("button", { name: "Начать" })).toBeEnabled({ timeout: 15_000 });
  await dialog.getByRole("button", { name: "Начать" }).click();
  await expect(dialog.getByRole("button", { name: "Стоп" })).toBeVisible({ timeout: 10_000 });
  await expect(dialog.getByRole("button", { name: "Закрыть" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Стоп" }).click();
  await expect(dialog.getByRole("button", { name: "Ещё дубль" })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("body")).toHaveCSS("overflow", overflowBefore);
});

test("лимит исчерпан: студия не открывается, лимит не растёт", async ({ page }) => {
  await setQuota("pro", 10);
  await page.goto(CASTING);
  await page.getByRole("button", { name: "Репетиция", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Репетиция" })).toHaveCount(0);
  await expect(page.getByText("Лимит репетиций на этот месяц")).toBeVisible();
  expect(await usedNow()).toBe(10);
});

test("последний дубль: после записи «Ещё дубль» заблокирован", async ({ page }) => {
  await setQuota("pro", 9);
  const dialog = await openStudio(page);
  await recordTake(page);
  await expect.poll(usedNow).toBe(10);
  await expect(dialog.getByRole("button", { name: "Ещё дубль" })).toBeDisabled();
});

test("тариф Стандарт: репетиции закрыты, открывается выбор тарифа", async ({ page }) => {
  await setQuota("standard", 0);
  await page.goto(CASTING);
  await expect(page.getByText("на Про и Премиум — камера, суфлёр, слейт")).toBeVisible();
  await page.getByRole("button", { name: "Репетиция", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Репетиция" })).toHaveCount(0);
});

test("прямой вызов API без лимита и под другой ролью", async ({ page }) => {
  await setQuota("pro", 10);
  const over = await page.request.post("/api/workspace/settings/rehearsal");
  expect(over.status()).toBe(409);
  const wrongRole = await page.request.post("/api/workspace/settings/rehearsal", { headers: { "x-kadr-as": "casting" } });
  expect(wrongRole.status()).toBe(403);
  const anon = await (await page.context().browser()!.newContext()).request.post(
    `${process.env.E2E_BASE_URL ?? "http://localhost:3000"}/api/workspace/settings/rehearsal`,
  );
  expect(anon.status()).toBe(401);
  expect(await usedNow()).toBe(10);
});

test("отказ в доступе к камере: понятная ошибка и «Повторить»", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __denied: boolean }).__denied = true;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      if ((window as unknown as { __denied: boolean }).__denied) {
        throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
      }
      return real(c);
    };
  });
  const dialog = await openStudio(page);
  await expect(dialog.getByRole("alert")).toContainText("Нет доступа к камере");
  await expect(dialog.getByRole("button", { name: "Камера…" })).toBeDisabled();
  await page.evaluate(() => ((window as unknown as { __denied: boolean }).__denied = false));
  await dialog.getByRole("button", { name: "Повторить" }).click();
  await expect(dialog.getByRole("button", { name: "Начать" })).toBeEnabled({ timeout: 15_000 });
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("камеры нет: сообщение, запись недоступна", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw Object.assign(new Error("none"), { name: "NotFoundError" });
    };
  });
  const dialog = await openStudio(page);
  await expect(dialog.getByRole("alert")).toContainText("не найдены");
  await expect(dialog.getByRole("button", { name: "Камера…" })).toBeDisabled();
});

test("во время записи включено предупреждение о перезагрузке, в простое — нет", async ({ page }) => {
  const dialog = await openStudio(page);
  const guarded = () =>
    page.evaluate(() => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
  await expect(dialog.getByRole("button", { name: "Начать" })).toBeEnabled({ timeout: 15_000 });
  expect(await guarded()).toBe(false);
  await dialog.getByRole("button", { name: "Начать" }).click();
  await expect(dialog.getByRole("button", { name: "Стоп" })).toBeVisible({ timeout: 10_000 });
  expect(await guarded()).toBe(true);
  await dialog.getByRole("button", { name: "Стоп" }).click();
  await expect(dialog.getByRole("button", { name: "Ещё дубль" })).toBeVisible({ timeout: 10_000 });
  expect(await guarded()).toBe(true);
});

test("после перезагрузки студия закрыта, счётчик сохранён", async ({ page }) => {
  const dialog = await openStudio(page);
  await recordTake(page);
  await expect.poll(usedNow).toBe(1);
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Репетиция" })).toHaveCount(0);
  await expect(page.getByText("ещё 9 из 10 в этом месяце")).toBeVisible();
  void dialog;
});

test("сбой загрузки при отправке: ошибка видна в студии, дубль не потерян", async ({ page }) => {
  await page.route("**/api/files/sign", (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }));
  const dialog = await openStudio(page);
  await recordTake(page);
  await dialog.getByRole("button", { name: "Отправить в кастинг" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.locator("video[controls]")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Отправить в кастинг" })).toBeEnabled();
});

test("кастинг-директору кнопки репетиции нет", async ({ page }) => {
  await page.goto(`${CASTING}?role=casting`);
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Репетиция", exact: true })).toHaveCount(0);
});

test.describe("мобильный экран", () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test("студия помещается в экран, без горизонтального скролла, кнопки доступны", async ({ page }) => {
    const dialog = await openStudio(page);
    const start = dialog.getByRole("button", { name: "Начать" });
    await expect(start).toBeEnabled({ timeout: 15_000 });
    const box = await start.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.y + box!.height).toBeLessThanOrEqual(640);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const stage = await dialog.locator(".rehearsal__stage").boundingBox();
    expect(stage!.width).toBeLessThanOrEqual(360);
    const close = await dialog.getByRole("button", { name: "Закрыть" }).boundingBox();
    expect(close!.width).toBeGreaterThanOrEqual(44);
  });
});
