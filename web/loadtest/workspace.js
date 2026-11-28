// k6 run -e BASE_URL=http://localhost:3000 -e COOKIE='kadr_session=...' loadtest/workspace.js
// Типичная сессия с постраничным API: снимок → каталог → поиск → страница 2 → лента.
// Только против локальной/staging-базы (после scripts/seed-scale.sql).
import http from "k6/http";
import { check, sleep } from "k6";

const BASE = __ENV.BASE_URL || "http://localhost:3000";
const params = { headers: { Cookie: __ENV.COOKIE || "", "x-kadr-as": "actor" } };

export const options = {
  scenarios: {
    browse: { executor: "constant-vus", vus: 50, duration: "1m" },
  },
  thresholds: { http_req_failed: ["rate<0.01"], http_req_duration: ["p(95)<500"] },
};

export default function () {
  const get = (path) => http.get(`${BASE}${path}`, params);
  check(get("/api/workspace"), { snapshot: (r) => r.status === 200 });
  const first = get("/api/workspace/castings?limit=24");
  check(first, { castings: (r) => r.status === 200 });
  const cursor = first.json("nextCursor");
  if (cursor) check(get(`/api/workspace/castings?limit=24&cursor=${encodeURIComponent(cursor)}`), { page2: (r) => r.status === 200 });
  check(get(`/api/workspace/castings?q=${encodeURIComponent("роль 12")}&limit=24`), { search: (r) => r.status === 200 });
  check(get("/api/workspace/projects?limit=24&format=series"), { projects: (r) => r.status === 200 });
  check(get("/api/workspace/feed?limit=10"), { feed: (r) => r.status === 200 });
  sleep(1);
}
