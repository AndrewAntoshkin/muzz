function stripOrigin(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("APP_URL must be http(s)");
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error("APP_URL must be an origin without a path");
  }
  return url.origin;
}

/**
 * Публичный origin для ссылок в письмах.
 * В проде не берём Host из запроса: им можно подменить ссылку сброса и забрать токен.
 * Свой домен задаётся `APP_URL`. Иначе годится `VERCEL_URL`.
 */
type AppUrlEnv = {
  APP_URL?: string;
  VERCEL_URL?: string;
  NODE_ENV?: string;
};

export function publicAppUrl(req?: Request, env: AppUrlEnv = process.env) {
  const configured = env.APP_URL?.trim();
  if (configured) return stripOrigin(configured);
  const vercel = env.VERCEL_URL?.trim();
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
  if (env.NODE_ENV !== "production") {
    const host = req?.headers.get("host")?.split(",")[0]?.trim();
    if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) return `http://${host}`;
    return "http://localhost:3000";
  }
  throw new Error("APP_URL must be set in production");
}
