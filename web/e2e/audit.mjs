// Аудит вёрстки: скриншоты + поиск горизонтального скролла/вылезающих элементов.
// node e2e/audit.mjs <outDir> [baseUrl]
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const out = process.argv[2] || "/tmp/shots";
const base = process.argv[3] || "http://localhost:3000";
const widths = [360, 390, 768, 1024, 1280, 1440];
const shotWidths = new Set([390, 1440]);
const pages = [
  ["home", "/"],
  ["faces", "/faces"],
  ["people", "/people/vzmetnev"],
  ["castings", "/castings"],
  ["casting", "/castings/tihiy-yanvar-second"],
  ["projects", "/projects"],
  ["project", "/projects/tihiy-yanvar"],
  ["messages", "/messages"],
  ["search", "/search"],
  ["responses", "/responses"],
  ["settings", "/settings"],
  ["agencies", "/agencies"],
  ["compose", "/compose"],
];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: "/usr/local/bin/google-chrome", args: ["--no-sandbox"] });
const report = [];
for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 700 ? 800 : 900 }, deviceScaleFactor: 1 });
  await ctx.request.post(base + "/api/auth/demo");
  const page = await ctx.newPage();
  for (const [name, path] of pages) {
    await page.goto(base + path, { waitUntil: "networkidle" }).catch(() => {});
    await page.waitForTimeout(400);
    const res = await page.evaluate(() => {
      const de = document.documentElement;
      const vw = de.clientWidth;
      const over = [];
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const cs = getComputedStyle(el);
        if (cs.position === "fixed" || cs.visibility === "hidden") continue;
        if (r.right > vw + 1 && !el.closest("[data-allow-scroll],.page-scroll [style*=overflow]")) {
          let p = el.parentElement, clipped = false;
          while (p && p !== document.body) {
            const o = getComputedStyle(p);
            if (/(auto|scroll|hidden|clip)/.test(o.overflowX) && p.getBoundingClientRect().right <= vw + 1) { clipped = true; break; }
            p = p.parentElement;
          }
          if (!clipped) over.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} r=${Math.round(r.right)}`);
        }
      }
      const small = [];
      if (vw < 700) for (const el of document.querySelectorAll("button,a[href],input,select")) {
        const r = el.getBoundingClientRect();
        if (r.width && r.height && (r.height < 32 || r.width < 32) && getComputedStyle(el).visibility !== "hidden" && !(el.tagName === "A" && el.closest("p,li") && el.textContent.trim().length > 12))
          small.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return { docScroll: de.scrollWidth > vw + 1 ? de.scrollWidth - vw : 0, over: [...new Set(over)].slice(0, 8), small: [...new Set(small)].slice(0, 8), url: location.pathname };
    });
    report.push({ w, name, ...res });
    if (shotWidths.has(w)) await page.screenshot({ path: `${out}/${name}-${w}.png`, fullPage: false });
  }
  await ctx.close();
}
await browser.close();
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
for (const r of report) if (r.docScroll || r.over.length || r.small.length) console.log(r.w, r.name, r.url, r.docScroll ? `HSCROLL+${r.docScroll}` : "", r.over.join("; "), r.small.length ? "TAP:" + r.small.join("; ") : "");
