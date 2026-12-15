"use client";

import React from "react";
import Link from "next/link";
import { ShieldAlert, ArrowRight } from "lucide-react";

export default function RetiredWhatsAppVerificationPage() {
  return (
    <div className="p-6 max-w-2xl mx-auto mt-10 rounded-2xl border border-white/10 bg-[#0c1017] text-center space-y-4">
      <ShieldAlert className="h-10 w-10 text-amber-400 mx-auto" />
      <h1 className="text-xl font-bold text-white">Module Retired — Records Preserved</h1>
      <p className="text-xs text-slate-400 leading-relaxed">
        WhatsApp Number Verification Studio has been removed from the Master Owner navigation flow. Historical verification batches and phone tables remain untouched in PostgreSQL. Use Google Contacts Management Studio to organize and export your contact directory.
      </p>
      <div className="pt-2">
        <Link href="/app/admin/whatsapp-contacts" className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5">
          Open Google Contacts Management Studio <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
