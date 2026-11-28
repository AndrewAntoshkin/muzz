import { Suspense } from "react";
import { ResetView } from "./ResetView";

export const dynamic = "force-dynamic";

export default function ResetPage() {
  return (
    <Suspense fallback={<div className="auth-boot">Загрузка…</div>}>
      <ResetView />
    </Suspense>
  );
}
