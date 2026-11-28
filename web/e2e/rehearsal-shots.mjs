// node e2e/rehearsal-shots.mjs <outDir> <baseUrl>
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
const out = process.argv[2];
const base = process.argv[3] || "http://localhost:3000";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "/usr/local/bin/google-chrome",
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
for (const [name, vp] of [["mobile", { width: 390, height: 780 }], ["desktop", { width: 1440, height: 900 }]]) {
  const ctx = await browser.newContext({ viewport: vp, permissions: ["camera", "microphone"] });
  await ctx.request.post(base + "/api/auth/demo");
  const page = await ctx.newPage();
  await page.goto(base + "/castings/avgust-lead", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/rehearsal-0-casting-${name}.png` });
  await page.getByRole("button", { name: "Репетиция", exact: true }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/rehearsal-1-live-${name}.png` });
  await page.getByRole("button", { name: "Начать" }).click();
  await page.waitForTimeout(4600);
  await page.screenshot({ path: `${out}/rehearsal-2-recording-${name}.png` });
  await page.getByRole("button", { name: "Стоп" }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/rehearsal-3-preview-${name}.png` });
  await ctx.close();
}
await browser.close();
