"use client";

import React from "react";
import Link from "next/link";
import { Send, FileSpreadsheet, ArrowRight } from "lucide-react";

export default function RetiredCampaignStudioPage() {
  return (
    <div className="p-6 max-w-2xl mx-auto mt-10 rounded-2xl border border-white/10 bg-[#0c1017] text-center space-y-4">
      <Send className="h-10 w-10 text-blue-400 mx-auto" />
      <h1 className="text-xl font-bold text-white">Outreach Streamlined to Cold Email &amp; Google Sheets</h1>
      <p className="text-xs text-slate-400 leading-relaxed">
        Campaign Studio has been retired from public navigation to keep your outreach workflow focused and reliable. Existing historical campaign records remain preserved safely in PostgreSQL.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <Link href="/app/outreach" className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5">
          Open Cold Email <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        <Link href="/app/signatures" className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5">
          <FileSpreadsheet className="h-3.5 w-3.5" /> Signature Studio
        </Link>
      </div>
    </div>
  );
}
