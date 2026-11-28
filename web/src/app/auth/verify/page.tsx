import { Suspense } from "react";
import { VerifyView } from "./VerifyView";

export const dynamic = "force-dynamic";

export default function VerifyPage() {
  return (
    <Suspense fallback={<div className="auth-boot">Загрузка…</div>}>
      <VerifyView />
    </Suspense>
  );
}
