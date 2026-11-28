/**
 * Перенос фото каталога в наше хранилище: внешние ссылки (агентства, akter1.ru, Кинопоиск),
 * локальные /assets/… и старые загрузки превращаются в набор img/<id>/… (thumb/card/full ×
 * AVIF/WebP), после чего ссылки в базе переписываются на card.webp.
 *
 *   npm run media:migrate -- --plan     инвентаризация: что и откуда; без сети и без записи
 *   npm run media:migrate               dry-run: скачать и сжать, ничего не записывая
 *   npm run media:migrate -- --apply    загрузить варианты и переписать ссылки
 *
 *   --concurrency=4    сколько источников обрабатывать одновременно
 *   --per-host=2       одновременных запросов к одному хосту
 *   --retries=3        повторы при сетевых ошибках и 408/425/429/5xx (учитывается Retry-After)
 *   --timeout=20000    таймаут одной попытки скачивания, мс
 *   --limit=N          взять первые N источников (поэтапный запуск)
 *   --host=akter1.ru   только этот хост; `local` — файлы репозитория и локальные загрузки
 *   --report=path      куда записать JSON-отчёт (по умолчанию .data/media-migration/)
 *   --allow-private-hosts  разрешить скачивание с localhost/частных адресов (тесты, старый MinIO)
 *
 * Идемпотентность: id набора — хэш содержимого; ссылки, уже указывающие в текущее хранилище,
 * пропускаются; UPDATE идёт по значению (WHERE url = старая), поэтому повторный запуск
 * доделывает только то, что упало, и ничего не дублирует.
 *
 * 152-ФЗ: фото людей из спарсенных анкет — персональные данные. Пока нет правового основания,
 * скрипт запускается только на локальной базе. С удалённой он работает лишь с --allow-remote-db,
 * а скачивание и запись — ещё и с MEDIA_MIGRATION_152FZ=confirmed (см. docs/media.md).
 */
import { config } from "dotenv";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { findStoredImage, storeImageVariants } from "../src/lib/media/images";
import { contentImageId, ImageDecodeError, renderImageVariants } from "../src/lib/media/process";
import {
  CANONICAL_FORMAT,
  CANONICAL_VARIANT,
  IMAGE_CONTENT_TYPES,
  imageKey,
  imageKeys,
  imageUrlFor,
  parseImageKey,
  parseImageUrl,
  type ParsedImageUrl,
} from "../src/lib/media/variants";
import { LOCAL_PUBLIC_PREFIX, localFilePath, publicObjectBase, putPublicObject, storageDriver } from "../src/lib/storage";

config({ path: ".env.local" });
config({ path: ".env" });

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(webRoot, "..");
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = "KadrMediaMigration/1.0";
const LOCAL_DB_HOSTS = new Set(["", "localhost", "127.0.0.1", "::1", "[::1]", "db", "postgres"]);
const UPLOAD_RE = /^\/api\/files\/([^/?#]+)\/content$/;

type Mode = "plan" | "dry-run" | "apply";
type SourceKind = "remote" | "asset" | "upload" | "rebase" | "stored" | "unsupported";
type Status = "planned" | "ready" | "migrated" | "already" | "skipped" | "failed";
type RefCount = { table: string; column: string; rows: number };

type Job = {
  from: string;
  kind: SourceKind;
  host: string;
  thirdParty: boolean;
  refs: RefCount[];
  media?: ParsedImageUrl;
};

type Entry = {
  from: string;
  source: SourceKind;
  host: string;
  thirdParty: boolean;
  refs: RefCount[];
  status: Status;
  to?: string;
  id?: string;
  /** Набор уже лежал в хранилище (тот же файл по другой ссылке или прошлый запуск). */
  reused?: boolean;
  bytesIn?: number;
  /** Все шесть объектов набора. */
  bytesOut?: number;
  /** card.webp — то, что реально грузит сетка каталога. */
  cardBytes?: number;
  width?: number;
  height?: number;
  sourceFormat?: string;
  attempts?: number;
  rowsUpdated?: number;
  error?: string;
  ms?: number;
};

type PatchLike = {
  photos?: { url?: unknown }[];
  showreel?: { poster?: unknown } | null;
  [key: string]: unknown;
};

class PermanentError extends Error {}
class FatalError extends Error {}
class RetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

const USAGE = `npm run media:migrate -- [--plan | --dry-run | --apply] [--concurrency=4] [--per-host=2]
  [--retries=3] [--timeout=20000] [--limit=N] [--host=example.com|local] [--report=path]
  [--allow-private-hosts] [--allow-remote-db]
Подробности — в шапке scripts/migrate-media.ts и в docs/media.md.`;

function parseArgs(argv: string[]) {
  const flags = new Map<string, string | true>();
  for (const arg of argv) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/i.exec(arg);
    if (!m) throw new FatalError(`Непонятный аргумент: ${arg}\n${USAGE}`);
    flags.set(m[1], m[2] ?? true);
  }
  const known = [
    "plan", "dry-run", "apply", "concurrency", "per-host", "retries", "timeout", "limit",
    "host", "report", "allow-private-hosts", "allow-remote-db", "help",
  ];
  for (const key of flags.keys()) {
    if (!known.includes(key)) throw new FatalError(`Неизвестный флаг --${key}\n${USAGE}`);
  }
  const modes = (["plan", "dry-run", "apply"] as const).filter((m) => flags.has(m));
  if (modes.length > 1) throw new FatalError("Выберите один режим: --plan, --dry-run или --apply");
  const num = (name: string, fallback: number, min: number) => {
    const raw = flags.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min) throw new FatalError(`--${name}: нужно целое число не меньше ${min}`);
    return n;
  };
  const str = (name: string) => {
    const raw = flags.get(name);
    return typeof raw === "string" && raw ? raw : undefined;
  };
  return {
    mode: (modes[0] ?? "dry-run") as Mode,
    concurrency: num("concurrency", 4, 1),
    perHost: num("per-host", 2, 1),
    retries: num("retries", 3, 0),
    timeoutMs: num("timeout", 20_000, 1000),
    limit: flags.has("limit") ? num("limit", 0, 1) : undefined,
    host: str("host")?.toLowerCase(),
    report: str("report"),
    allowPrivateHosts: flags.has("allow-private-hosts"),
    allowRemoteDb: flags.has("allow-remote-db"),
    help: flags.has("help"),
  };
}

type Options = ReturnType<typeof parseArgs>;

function databaseHost(url: string) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Прод и любые удалённые базы — только осознанно: это перенос персональных данных. */
function guardDatabase(opts: Options, host: string) {
  if (LOCAL_DB_HOSTS.has(host)) return;
  const why =
    `База ${host} не похожа на локальную. Фото из спарсенных анкет — персональные данные (152-ФЗ): ` +
    "пока нет правового основания (согласия или иного законного основания), запускайте перенос только на локальной копии.";
  if (!opts.allowRemoteDb) {
    throw new FatalError(`${why}\nЕсли решение юристов уже есть — повторите с --allow-remote-db и MEDIA_MIGRATION_152FZ=confirmed.`);
  }
  if (opts.mode !== "plan" && process.env.MEDIA_MIGRATION_152FZ !== "confirmed") {
    throw new FatalError(`${why}\nДля --dry-run/--apply на удалённой базе нужен ещё MEDIA_MIGRATION_152FZ=confirmed.`);
  }
}

function hostOf(url: string) {
  if (url.startsWith("/")) return "local";
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "-";
  }
}

function isPrivateHostname(hostname: string) {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h.includes(":")) return h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:");
  return (
    h === "0.0.0.0" ||
    /^(127|10)\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)
  );
}

function storageInfo() {
  const driver = storageDriver();
  const base = publicObjectBase();
  const baseHost = base && /^https?:\/\//.test(base) ? hostOf(base) : null;
  const isOwnHost = (host: string) =>
    host === baseHost || (driver === "blob" && host.endsWith(".public.blob.vercel-storage.com"));
  const isCurrent = (mediaBase: string) =>
    base !== null ? mediaBase === base : driver === "blob" && isOwnHost(hostOf(mediaBase));
  return { driver, base, isOwnHost, isCurrent };
}

type Storage = ReturnType<typeof storageInfo>;

async function collectRefs(sql: postgres.Sql) {
  const rows = await sql<{ tbl: string; col: string; url: string; rows: number }[]>`
    select 'people' as tbl, 'image_url' as col, image_url as url, count(*)::int as rows
      from people where coalesce(image_url, '') <> '' group by image_url
    union all
    select 'people', 'cover_url', cover_url, count(*)::int
      from people where coalesce(cover_url, '') <> '' group by cover_url
    union all
    select 'person_photos', 'url', url, count(*)::int
      from person_photos where url <> '' group by url
    union all
    select 'people', 'card.showreel.poster', card->'showreel'->>'poster', count(*)::int
      from people where coalesce(card->'showreel'->>'poster', '') <> '' group by card->'showreel'->>'poster'
  `;
  const refs = new Map<string, RefCount[]>();
  const add = (url: string, table: string, column: string, count = 1) => {
    const list = refs.get(url) ?? [];
    const same = list.find((r) => r.table === table && r.column === column);
    if (same) same.rows += count;
    else list.push({ table, column, rows: count });
    refs.set(url, list);
  };
  for (const row of rows) add(row.url, row.tbl, row.col, row.rows);

  // Демо-правки профилей лежат JSON-ом: фото и постер шоурила внутри patch.
  const patches = await sql<{ patch: PatchLike }[]>`select patch from profile_patches`;
  for (const { patch } of patches) {
    for (const photo of Array.isArray(patch?.photos) ? patch.photos : []) {
      if (typeof photo?.url === "string" && photo.url) add(photo.url, "profile_patches", "patch.photos");
    }
    const poster = patch?.showreel?.poster;
    if (typeof poster === "string" && poster) add(poster, "profile_patches", "patch.showreel.poster");
  }
  return refs;
}

function classify(from: string, refs: RefCount[], storage: Storage): Job {
  const job = { from, refs, thirdParty: false };
  const media = parseImageUrl(from);
  if (media) {
    const host = hostOf(media.base);
    // Ссылка по нашей схеме img/<id>/… — это наш же объект в прежнем хранилище, а не чужой сайт.
    if (storage.isCurrent(media.base)) return { ...job, kind: "stored", host };
    return { ...job, kind: "rebase", host, media };
  }
  if (from.startsWith("/assets/")) return { ...job, kind: "asset", host: "local" };
  if (UPLOAD_RE.test(from)) return { ...job, kind: "upload", host: "local" };
  if (/^https?:\/\//i.test(from)) {
    const host = hostOf(from);
    return { ...job, kind: "remote", host, thirdParty: !storage.isOwnHost(host) };
  }
  return { ...job, kind: "unsupported", host: "-" };
}

function limiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((wake) => waiting.push(wake));
    else active += 1;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

function retryAfterMs(value: string | null) {
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.min(60_000, Math.max(0, ms)) : undefined;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function withRetries<T>(retries: number, fn: () => Promise<T>): Promise<{ value: T; attempts: number }> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return { value: await fn(), attempts: attempt };
    } catch (err) {
      const permanent = err instanceof PermanentError || err instanceof ImageDecodeError || err instanceof FatalError;
      if (permanent || attempt > retries) {
        if (err instanceof Error) Object.assign(err, { attempts: attempt });
        throw err;
      }
      const backoff = Math.min(15_000, 500 * 2 ** (attempt - 1)) * (0.5 + Math.random());
      await sleep(err instanceof RetryableError && err.retryAfterMs !== undefined ? err.retryAfterMs : backoff);
    }
  }
}

async function readLimited(res: Response, max: number) {
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new PermanentError(`слишком большой файл (${declared} байт)`);
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new PermanentError(`слишком большой файл (больше ${max} байт)`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function makeDownloader(opts: Options, storage: Storage) {
  return async function download(url: string): Promise<Buffer> {
    const signal = AbortSignal.timeout(opts.timeoutMs);
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const target = new URL(current);
      if (!/^https?:$/.test(target.protocol)) throw new PermanentError(`протокол ${target.protocol} не поддерживается`);
      if (!opts.allowPrivateHosts && !storage.isOwnHost(target.host) && isPrivateHostname(target.hostname)) {
        throw new PermanentError(`частный адрес ${target.host} (нужен --allow-private-hosts)`);
      }
      const res = await fetch(current, {
        redirect: "manual",
        signal,
        headers: { "User-Agent": USER_AGENT, Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8" },
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => undefined);
        current = new URL(location, current).toString();
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        const message = `HTTP ${res.status}`;
        if ([408, 425, 429].includes(res.status) || res.status >= 500) {
          throw new RetryableError(message, retryAfterMs(res.headers.get("retry-after")));
        }
        throw new PermanentError(message);
      }
      const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (type.startsWith("text/") || type.endsWith("json") || type.endsWith("xml")) {
        await res.body?.cancel().catch(() => undefined);
        throw new PermanentError(`вместо картинки пришёл ${type}`);
      }
      return readLimited(res, MAX_SOURCE_BYTES);
    }
    throw new PermanentError("слишком много редиректов");
  };
}

async function readAsset(url: string) {
  const rel = decodeURIComponent(url.split(/[?#]/)[0].slice("/assets/".length));
  for (const root of [resolve(repoRoot, "assets"), resolve(webRoot, "public", "assets")]) {
    const path = resolve(root, rel);
    if (!path.startsWith(root + sep)) throw new PermanentError("путь вне каталога assets");
    try {
      return await readFile(path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  throw new PermanentError("файла нет ни в assets/, ни в web/public/assets/");
}

async function readLocalFile(path: string, label: string) {
  try {
    return await readFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new PermanentError(`нет файла ${label}`);
    throw err;
  }
}

/** Переписать ссылку во всех местах сразу; по значению, поэтому повторный запуск безопасен. */
async function rewriteRefs(sql: postgres.Sql, from: string, to: string) {
  return sql.begin(async (tx) => {
    let rows = 0;
    rows += (await tx`update people set image_url = ${to} where image_url = ${from}`).count;
    rows += (await tx`update people set cover_url = ${to} where cover_url = ${from}`).count;
    rows += (await tx`update person_photos set url = ${to} where url = ${from}`).count;
    rows += (
      await tx`
        update people set card = jsonb_set(card, '{showreel,poster}', to_jsonb(${to}::text))
        where card->'showreel'->>'poster' = ${from}`
    ).count;
    // sql.json, а не JSON.stringify: postgres.js сам сериализует jsonb-параметры, строка ушла бы JSON-строкой.
    const patches = await tx<{ person_slug: string; patch: PatchLike }[]>`
      select person_slug, patch from profile_patches
      where patch->'showreel'->>'poster' = ${from}
         or patch->'photos' @> ${sql.json([{ url: from }])}
      for update`;
    for (const row of patches) {
      const patch = row.patch;
      const next: PatchLike = { ...patch };
      if (Array.isArray(patch.photos)) next.photos = patch.photos.map((p) => (p?.url === from ? { ...p, url: to } : p));
      if (patch.showreel?.poster === from) next.showreel = { ...patch.showreel, poster: to };
      await tx`update profile_patches set patch = ${sql.json(next as postgres.JSONValue)} where person_slug = ${row.person_slug}`;
      rows += 1;
    }
    return rows;
  });
}

function shorten(url: string, max = 72) {
  return url.length <= max ? url : `${url.slice(0, 34)}…${url.slice(-(max - 35))}`;
}

function kb(bytes?: number) {
  return bytes === undefined ? "?" : `${Math.round(bytes / 1024)} КБ`;
}

function plural(n: number, one: string, few: string, many: string) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  const word = mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many;
  return `${n} ${word}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new FatalError("DATABASE_URL не задан (.env.local)");
  const dbHost = databaseHost(dbUrl);
  guardDatabase(opts, dbHost);

  const storage = storageInfo();
  if (opts.mode !== "plan" && !storage.driver) {
    throw new FatalError("Хранилище не настроено: нужен BLOB_READ_WRITE_TOKEN или S3_*/R2_* (см. .env.example)");
  }
  if (opts.mode === "apply" && storage.driver === "local" && !LOCAL_DB_HOSTS.has(dbHost)) {
    throw new FatalError("Локальный диск как хранилище для удалённой базы: ссылки /media/… там не откроются");
  }

  const sql = postgres(dbUrl, { prepare: false, max: Math.min(opts.concurrency, 4) + 1, onnotice: () => undefined });
  const startedAt = new Date();
  const entries: Entry[] = [];
  let fatal = null as Error | null;
  try {
    const refs = await collectRefs(sql);
    let jobs = [...refs].map(([from, r]) => classify(from, r, storage)).sort((a, b) => a.from.localeCompare(b.from));
    if (opts.host) jobs = jobs.filter((j) => j.host === opts.host || j.host.split(":")[0] === opts.host);
    const passive = jobs.filter((j) => j.kind === "stored" || j.kind === "unsupported");
    let active = jobs.filter((j) => j.kind !== "stored" && j.kind !== "unsupported");
    if (opts.limit) active = active.slice(0, opts.limit);

    const thirdParty = active.filter((j) => j.thirdParty);
    console.log(
      `media:migrate · режим ${opts.mode} · база ${dbHost || "local socket"} · хранилище ${storage.driver ?? "—"}` +
        (storage.base ? ` (${storage.base})` : ""),
    );
    console.log(
      `Источников: ${jobs.length} (в работу ${active.length}; уже в хранилище ${passive.filter((j) => j.kind === "stored").length}; ` +
        `не поддерживаются ${passive.filter((j) => j.kind === "unsupported").length})`,
    );
    const byHost = new Map<string, number>();
    for (const j of active) byHost.set(j.host, (byHost.get(j.host) ?? 0) + 1);
    if (byHost.size) {
      console.log(`По хостам: ${[...byHost].sort((a, b) => b[1] - a[1]).map(([h, n]) => `${h} ${n}`).join(" · ")}`);
    }
    if (thirdParty.length) {
      console.log(
        `ВНИМАНИЕ: ${plural(thirdParty.length, "источник", "источника", "источников")} со сторонних сайтов. ` +
          "Фото из спарсенных анкет — персональные данные; перенос в прод только после решения по 152-ФЗ.",
      );
    }

    for (const job of passive) {
      entries.push({
        from: job.from,
        source: job.kind,
        host: job.host,
        thirdParty: job.thirdParty,
        refs: job.refs,
        status: job.kind === "stored" ? "already" : "skipped",
        error: job.kind === "unsupported" ? "ссылка не похожа на картинку из сети или репозитория" : undefined,
      });
    }

    const download = makeDownloader(opts, storage);
    const hostLimits = new Map<string, ReturnType<typeof limiter>>();
    const perHost = <T>(host: string, fn: () => Promise<T>) => {
      let limit = hostLimits.get(host);
      if (!limit) hostLimits.set(host, (limit = limiter(opts.perHost)));
      return limit(fn);
    };
    const storing = new Map<string, Promise<string>>();
    const storeOnce = (id: string, fn: () => Promise<string>) => {
      let pending = storing.get(id);
      if (!pending) {
        pending = fn();
        storing.set(id, pending);
        pending.catch(() => storing.delete(id));
      }
      return pending;
    };
    let publicCheck: Promise<void> | null = null;
    const verifyPublicRead = (url: string) => {
      publicCheck ??= (async () => {
        if (url.startsWith("/")) return;
        const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(opts.timeoutMs) });
        if (!res.ok) {
          throw new FatalError(
            `Загруженный объект не открывается по публичной ссылке (HTTP ${res.status}): ${url}\n` +
              "Проверьте публичное чтение бакета (npm run storage:ensure) и S3_PUBLIC_BASE_URL. Ссылки в базе не тронуты.",
          );
        }
        const cacheControl = res.headers.get("cache-control") || "";
        if (!/max-age=\d{6,}/.test(cacheControl)) {
          console.warn(`! У объектов нет долгого Cache-Control (${cacheControl || "пусто"}) — проверьте CDN/бакет.`);
        }
      })();
      return publicCheck;
    };
    const predictedUrl = (id: string) => (storage.base ? imageUrlFor(storage.base, id) : `<blob>/${imageKey(id, CANONICAL_VARIANT, CANONICAL_FORMAT)}`);

    const loadSource = (job: Job): Promise<Buffer> => {
      if (job.kind === "asset") return readAsset(job.from);
      if (job.kind === "upload") {
        const id = UPLOAD_RE.exec(job.from)?.[1] ?? "";
        return sql<{ storage_key: string }[]>`select storage_key from files where id = ${id}`.then(([row]) => {
          if (!row) throw new PermanentError("нет записи в files");
          return readLocalFile(localFilePath(row.storage_key), `.data/uploads/${row.storage_key}`);
        });
      }
      return perHost(job.host, () => download(job.from));
    };

    async function migrate(job: Job, entry: Entry) {
      const { value: source, attempts } = await withRetries(opts.retries, () => loadSource(job));
      entry.attempts = attempts;
      entry.bytesIn = source.length;
      const id = contentImageId(source);
      entry.id = id;
      const existing = await findStoredImage(id);
      if (existing) {
        entry.reused = true;
        entry.to = existing;
        return;
      }
      const rendered = await renderImageVariants(source, { lenient: true });
      entry.width = rendered.width;
      entry.height = rendered.height;
      entry.sourceFormat = rendered.sourceFormat;
      entry.bytesOut = rendered.variants.reduce((sum, v) => sum + v.body.length, 0);
      entry.cardBytes = rendered.variants.find((v) => v.variant === CANONICAL_VARIANT && v.format === CANONICAL_FORMAT)?.body.length;
      if (opts.mode === "dry-run") {
        entry.to = predictedUrl(id);
        return;
      }
      entry.to = await storeOnce(id, async () => (await withRetries(opts.retries, () => storeImageVariants(id, rendered))).value);
    }

    /** Ссылка уже на наш набор, но в другом хранилище (переезд провайдера): копируем шесть объектов. */
    async function rebase(job: Job, entry: Entry) {
      const media = job.media!;
      entry.id = media.id;
      const existing = await findStoredImage(media.id);
      if (existing) {
        entry.reused = true;
        entry.to = existing;
        return;
      }
      const objects: { key: string; body: Buffer }[] = [];
      for (const key of imageKeys(media.id)) {
        const { value: body, attempts } = await withRetries(opts.retries, () =>
          media.base === LOCAL_PUBLIC_PREFIX
            ? readLocalFile(localFilePath(key), `.data/uploads/${key}`)
            : perHost(job.host, () => download(`${media.base}/${key}`)),
        );
        entry.attempts = Math.max(entry.attempts ?? 0, attempts);
        objects.push({ key, body });
      }
      entry.bytesIn = objects.reduce((sum, o) => sum + o.body.length, 0);
      entry.bytesOut = entry.bytesIn;
      const canonical = imageKey(media.id, CANONICAL_VARIANT, CANONICAL_FORMAT);
      entry.cardBytes = objects.find((o) => o.key === canonical)?.body.length;
      if (opts.mode === "dry-run") {
        entry.to = predictedUrl(media.id);
        return;
      }
      for (const { key, body } of objects) {
        const format = parseImageKey(key)!.format;
        const { value: url } = await withRetries(opts.retries, () => putPublicObject(key, body, IMAGE_CONTENT_TYPES[format]));
        if (key === canonical) entry.to = url;
      }
    }

    let stopping = false;
    process.once("SIGINT", () => {
      stopping = true;
      console.log("\nОстанавливаюсь: дожидаюсь начатых, новые не беру (повторный Ctrl+C — прервать сразу).");
    });

    let next = 0;
    let done = 0;
    const width = String(active.length).length;
    async function worker() {
      while (next < active.length) {
        const job = active[next++];
        const started = Date.now();
        const entry: Entry = {
          from: job.from,
          source: job.kind,
          host: job.host,
          thirdParty: job.thirdParty,
          refs: job.refs,
          status: "planned",
        };
        entries.push(entry);
        if (opts.mode === "plan") continue;
        if (stopping || fatal) {
          entry.status = "skipped";
          entry.error = fatal ? "остановлено после фатальной ошибки" : "прервано";
          continue;
        }
        try {
          if (job.kind === "rebase") await rebase(job, entry);
          else await migrate(job, entry);
          if (opts.mode === "apply") {
            await verifyPublicRead(entry.to!);
            entry.rowsUpdated = await rewriteRefs(sql, job.from, entry.to!);
            entry.status = "migrated";
          } else {
            entry.status = "ready";
          }
        } catch (err) {
          entry.status = "failed";
          entry.error = err instanceof Error ? err.message : String(err);
          const attempts = (err as { attempts?: number }).attempts;
          if (attempts) entry.attempts = attempts;
          if (err instanceof FatalError) fatal ??= err;
        }
        entry.ms = Date.now() - started;
        done += 1;
        const refsCount = job.refs.reduce((sum, r) => sum + r.rows, 0);
        const detail =
          entry.status === "failed"
            ? `ошибка: ${entry.error}`
            : `→ ${shorten(entry.to ?? "", 64)}${entry.reused ? " (уже было)" : ` (${kb(entry.bytesIn)} → card ${kb(entry.cardBytes)})`}`;
        console.log(
          `[${String(done).padStart(width)}/${active.length}] ${entry.status.padEnd(8)} ${shorten(job.from)} ${detail} · ` +
            plural(refsCount, "ссылка", "ссылки", "ссылок"),
        );
      }
    }
    await Promise.all(Array.from({ length: Math.min(opts.concurrency, Math.max(1, active.length)) }, worker));
  } finally {
    await sql.end({ timeout: 5 });
  }

  const count = (status: Status) => entries.filter((e) => e.status === status).length;
  const totals = {
    sources: entries.length,
    refs: entries.reduce((sum, e) => sum + e.refs.reduce((s, r) => s + r.rows, 0), 0),
    planned: count("planned"),
    ready: count("ready"),
    migrated: count("migrated"),
    reused: entries.filter((e) => e.reused).length,
    already: count("already"),
    skipped: count("skipped"),
    failed: count("failed"),
    rowsUpdated: entries.reduce((sum, e) => sum + (e.rowsUpdated ?? 0), 0),
    bytesIn: entries.reduce((sum, e) => sum + (e.bytesIn ?? 0), 0),
    bytesOut: entries.reduce((sum, e) => sum + (e.bytesOut ?? 0), 0),
    cardBytes: entries.reduce((sum, e) => sum + (e.cardBytes ?? 0), 0),
    thirdPartySources: entries.filter((e) => e.thirdParty).length,
  };
  const byHost: Record<string, { sources: number; failed: number; thirdParty: boolean }> = {};
  for (const e of entries) {
    const row = (byHost[e.host] ??= { sources: 0, failed: 0, thirdParty: e.thirdParty });
    row.sources += 1;
    if (e.status === "failed") row.failed += 1;
  }
  const report = {
    mode: opts.mode,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    database: dbHost || "local socket",
    storage: { driver: storage.driver, base: storage.base },
    options: { ...opts, help: undefined },
    totals,
    byHost,
    fatal: fatal?.message,
    entries: entries.sort((a, b) => a.from.localeCompare(b.from)),
  };
  const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
  const reportPath = resolve(opts.report ?? resolve(webRoot, ".data", "media-migration", `${stamp}-${opts.mode}.json`));
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);

  console.log(
    `\nИтог (${opts.mode}): источников ${totals.sources}, ссылок в базе ${totals.refs}. ` +
      [
        opts.mode === "plan" ? `к переносу ${totals.planned}` : "",
        opts.mode === "dry-run" ? `готово к переносу ${totals.ready}` : "",
        opts.mode === "apply" ? `перенесено ${totals.migrated} (строк обновлено ${totals.rowsUpdated})` : "",
        totals.reused ? `из них уже лежали в хранилище ${totals.reused}` : "",
        `уже в хранилище ${totals.already}`,
        `пропущено ${totals.skipped}`,
        `ошибок ${totals.failed}`,
      ]
        .filter(Boolean)
        .join(" · "),
  );
  if (totals.bytesOut) {
    console.log(
      `Объём: исходники ${kb(totals.bytesIn)}; все варианты ${kb(totals.bytesOut)}; ` +
        `card.webp (их грузит каталог) ${kb(totals.cardBytes)}`,
    );
  }
  console.log(`Отчёт: ${relative(process.cwd(), reportPath) || reportPath}`);
  if (fatal) {
    console.error(`\n${fatal.message}`);
    return 1;
  }
  return totals.failed ? 2 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof FatalError ? err.message : err);
    process.exit(1);
  },
);
