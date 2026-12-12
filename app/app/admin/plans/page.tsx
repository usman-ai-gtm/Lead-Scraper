"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Part 6: Legacy Migration screen retired cleanly — client plans & billing are managed directly inside /app/admin/clients.
export default function RetiredPlansRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/app/admin/clients");
  }, [router]);
  return (
    <div className="p-8 text-xs text-slate-400">
      Redirecting to Client Accounts &amp; Subscriptions...
    </div>
  );
}
