"use client";

import React from "react";
import Link from "next/link";
import { Globe, ArrowRight } from "lucide-react";

export default function RetiredLiveResearchPage() {
  return (
    <div className="p-6 max-w-2xl mx-auto mt-10 rounded-2xl border border-white/10 bg-[#0c1017] text-center space-y-4">
      <Globe className="h-10 w-10 text-amber-400 mx-auto" />
      <h1 className="text-xl font-bold text-white">Live Research Studio Retired — Historical Sessions Preserved</h1>
      <p className="text-xs text-slate-400 leading-relaxed">
        Live Research Studio has been removed from the Master Owner navigation flow. All previous research sessions remain intact in PostgreSQL. Continue your web and multi-platform research in All Other Resources or Google Maps Research Studio.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <Link href="/app/admin/other-resources" className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5">
          Open All Other Resources <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        <Link href="/app/admin/maps-research" className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-semibold">
          Google Maps Research Studio
        </Link>
      </div>
    </div>
  );
}
