import { describe, expect, it, vi, afterEach } from "vitest";
import {
  MAX_TAPE_MS,
  formatTapeTime,
  mediaErrorMessage,
  pickRecorderMime,
  rehearsalCues,
  rehearsalLeft,
  rehearsalMonthKey,
  rehearsalsUsed,
  studioSubtitle,
  tapeContainer,
  tapeFileName,
} from "@/lib/rehearsal";
import { rehearsalCap } from "@/lib/plans";
import type { Casting } from "@/lib/productions";

const base = {
  slug: "x",
  title: "Роль",
  roleLabel: "Главная",
  text: "",
  scenes: [],
} as unknown as Casting;

afterEach(() => vi.unstubAllGlobals());

describe("лимиты репетиций", () => {
  it("тариф: стандарт 0, про 10, премиум безлимит", () => {
    expect(rehearsalCap("standard")).toBe(0);
    expect(rehearsalCap("pro")).toBe(10);
    expect(rehearsalCap("premium")).toBe(Infinity);
  });

  it("остаток не уходит ниже нуля и бесконечен на премиуме", () => {
    expect(rehearsalLeft("pro", 3)).toBe(7);
    expect(rehearsalLeft("pro", 10)).toBe(0);
    expect(rehearsalLeft("pro", 99)).toBe(0);
    expect(rehearsalLeft("standard", 0)).toBe(0);
    expect(rehearsalLeft("premium", 1000)).toBe(Infinity);
  });

  it("счётчик обнуляется в новом месяце и считается по Москве", () => {
    const key = rehearsalMonthKey();
    expect(key).toMatch(/^\d{4}-\d{2}$/);
    expect(rehearsalsUsed({ rehearsalsUsed: 4, rehearsalsMonth: key })).toBe(4);
    expect(rehearsalsUsed({ rehearsalsUsed: 4, rehearsalsMonth: "2000-01" })).toBe(0);
    expect(rehearsalsUsed({})).toBe(0);
    // 31 января 22:00 UTC — в Москве уже 1 февраля
    expect(rehearsalMonthKey(new Date("2026-01-31T22:00:00Z"))).toBe("2026-02");
    expect(rehearsalMonthKey(new Date("2026-01-31T20:59:00Z"))).toBe("2026-01");
  });
});

describe("суфлёр", () => {
  it("для известного кастинга отдаёт готовый сценарий", () => {
    const cues = rehearsalCues({ ...base, slug: "tihiy-yanvar-second" });
    expect(cues.some((c) => c.who === "you")).toBe(true);
    expect(cues.some((c) => c.who === "them")).toBe(true);
  });

  it("пустое описание даёт запасной диалог, а не пустой экран", () => {
    const cues = rehearsalCues(base);
    expect(cues[0]).toEqual({ who: "note", text: "Главная · Роль" });
    expect(cues.filter((c) => c.who !== "note").length).toBeGreaterThan(0);
  });

  it("не дублирует роль в заголовке, если она уже есть в названии", () => {
    const cues = rehearsalCues({ ...base, title: "Главная мужская · «Август»", roleLabel: "Главная мужская" });
    expect(cues[0].text).toBe("Главная мужская · «Август»");
  });

  it("подзаголовок студии не повторяет проект", () => {
    expect(studioSubtitle("Роль · «Август»", "«Август»")).toBe("Роль · «Август»");
    expect(studioSubtitle("Роль", "«Август»")).toBe("Роль · «Август»");
    expect(studioSubtitle("Роль")).toBe("Роль");
  });

  it("режет длинный текст на реплики, чередует «вы» и «партнёр», максимум 5", () => {
    const text = Array.from({ length: 12 }, (_, i) => `Это достаточно длинная реплика номер ${i}`).join(". ") + ".";
    const cues = rehearsalCues({ ...base, text }).filter((c) => c.who !== "note");
    expect(cues).toHaveLength(5);
    expect(cues.map((c) => c.who)).toEqual(["you", "them", "you", "them", "you"]);
  });

  it("добавляет сцены как заметки и не падает без scenes", () => {
    const withScenes = rehearsalCues({ ...base, scenes: [{ title: "Сцена 1", meta: "кухня" }] } as unknown as Casting);
    expect(withScenes).toContainEqual({ who: "note", text: "Сцена 1 · кухня" });
    expect(() => rehearsalCues({ ...base, scenes: undefined } as unknown as Casting)).not.toThrow();
  });

  it("очень длинная реплика без точек остаётся одной репликой", () => {
    const text = "слово ".repeat(2000);
    const cues = rehearsalCues({ ...base, text }).filter((c) => c.who !== "note");
    expect(cues).toHaveLength(1);
  });
});

describe("запись", () => {
  it("формат времени", () => {
    expect(formatTapeTime(0)).toBe("0:00");
    expect(formatTapeTime(65_000)).toBe("1:05");
    expect(formatTapeTime(-5)).toBe("0:00");
    expect(formatTapeTime(MAX_TAPE_MS)).toBe("3:00");
  });

  it("контейнер и имя файла", () => {
    expect(tapeContainer('video/mp4;codecs="avc1.42E01E"')).toBe("mp4");
    expect(tapeContainer("video/quicktime")).toBe("mp4");
    expect(tapeContainer("video/webm;codecs=vp9")).toBe("webm");
    expect(tapeFileName("video/webm")).toMatch(/^kadr-rehearsal-\d{8}T\d{4}\.webm$/);
  });

  it("выбор mime: нет MediaRecorder — пустая строка; иначе первый поддержанный", () => {
    vi.stubGlobal("MediaRecorder", undefined);
    expect(pickRecorderMime()).toBe("");
    vi.stubGlobal("MediaRecorder", { isTypeSupported: (t: string) => t === "video/webm" });
    expect(pickRecorderMime()).toBe("video/webm");
    vi.stubGlobal("MediaRecorder", { isTypeSupported: () => false });
    expect(pickRecorderMime()).toBe("");
  });

  it("понятные ошибки камеры", () => {
    const named = (name: string) => Object.assign(new Error("x"), { name });
    expect(mediaErrorMessage(named("NotAllowedError"))).toMatch(/Нет доступа/);
    expect(mediaErrorMessage(named("NotFoundError"))).toMatch(/не найдены/);
    expect(mediaErrorMessage(named("NotReadableError"))).toMatch(/занята/);
    expect(mediaErrorMessage(new Error("timeout"))).toMatch(/не отвечает/);
    expect(mediaErrorMessage("что-то")).toMatch(/Повторить/);
  });
});
