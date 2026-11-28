import { Suspense } from "react";
import { ForgotView } from "./ForgotView";

export const dynamic = "force-dynamic";

export default function ForgotPage() {
  return (
    <Suspense fallback={<div className="auth-boot">Загрузка…</div>}>
      <ForgotView captchaSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null} />
    </Suspense>
  );
}
