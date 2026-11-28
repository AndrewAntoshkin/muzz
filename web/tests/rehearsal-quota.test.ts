import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
let reachable = false;
if (url) {
  const probe = postgres(url, { max: 1, connect_timeout: 3 });
  reachable = await probe`select 1`.then(() => true, () => false);
  await probe.end({ timeout: 1 });
}

const slug = `test-rehearsal-${Date.now()}`;
const viewer = (role: "actor" | "casting" = "actor") => ({ userId: "u", slug, role, demo: false, admin: false });

describe.skipIf(!reachable)("серверный лимит репетиций (Postgres)", () => {
  let sql: ReturnType<typeof postgres>;
  let consumeRehearsal: typeof import("@/server/workspace/personal").consumeRehearsal;
  let monthKey: string;

  beforeAll(async () => {
    sql = postgres(url!, { max: 1 });
    ({ consumeRehearsal } = await import("@/server/workspace/personal"));
    monthKey = (await import("@/lib/rehearsal")).rehearsalMonthKey();
  });

  afterAll(async () => {
    await sql`delete from user_settings where owner_slug = ${slug}`;
    await sql.end({ timeout: 1 });
  });

  async function setup(plan: string, used: number, month = monthKey) {
    await sql`insert into user_settings (owner_slug, plan, rehearsals_used, rehearsals_month)
      values (${slug}, ${plan}, ${used}, ${month})
      on conflict (owner_slug) do update set plan = ${plan}, rehearsals_used = ${used}, rehearsals_month = ${month}`;
  }

  it("увеличивает счётчик на Про", async () => {
    await setup("pro", 2);
    const res = await consumeRehearsal(viewer());
    expect(res.settings.rehearsalsUsed).toBe(3);
  });

  it("на 10 из 10 — 409, счётчик не растёт", async () => {
    await setup("pro", 10);
    await expect(consumeRehearsal(viewer())).rejects.toMatchObject({ status: 409 });
    const [row] = await sql`select rehearsals_used from user_settings where owner_slug = ${slug}`;
    expect(row.rehearsals_used).toBe(10);
  });

  it("новый месяц сбрасывает счётчик в 1", async () => {
    await setup("pro", 10, "2000-01");
    const res = await consumeRehearsal(viewer());
    expect(res.settings.rehearsalsUsed).toBe(1);
    expect(res.settings.rehearsalsMonth).toBe(monthKey);
  });

  it("стандарт не может репетировать", async () => {
    await setup("standard", 0);
    await expect(consumeRehearsal(viewer())).rejects.toMatchObject({ status: 409 });
  });

  it("премиум без лимита", async () => {
    await setup("premium", 500);
    const res = await consumeRehearsal(viewer());
    expect(res.settings.rehearsalsUsed).toBe(501);
  });

  it("не-актёр получает 403", async () => {
    await setup("pro", 0);
    await expect(consumeRehearsal(viewer("casting"))).rejects.toMatchObject({ status: 403 });
  });

  it("параллельные запросы не обходят лимит", async () => {
    await setup("pro", 8);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => consumeRehearsal(viewer())));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    const [row] = await sql`select rehearsals_used from user_settings where owner_slug = ${slug}`;
    expect(row.rehearsals_used).toBe(10);
  });
});
