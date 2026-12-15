"use client";

import React from "react";
import Link from "next/link";
import { LayoutDashboard, ArrowRight } from "lucide-react";

export default function RetiredInboundStudioPage() {
  return (
    <div className="p-6 max-w-2xl mx-auto mt-10 rounded-2xl border border-white/10 bg-[#0c1017] text-center space-y-4">
      <LayoutDashboard className="h-10 w-10 text-slate-400 mx-auto" />
      <h1 className="text-xl font-bold text-white">Inbound Studio Removed From Public Workflow</h1>
      <p className="text-xs text-slate-400 leading-relaxed">
        Inbound Studio has been removed from public navigation while preserving existing database records and lead/outreach integrations.
      </p>
      <div className="pt-2">
        <Link href="/app" className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5">
          Return to Dashboard <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
