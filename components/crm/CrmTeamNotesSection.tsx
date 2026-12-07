"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Lock, MessageSquare, CheckSquare, Plus } from "lucide-react";

export function CrmTeamNotesSection() {
  const [notes, setNotes] = useState<any[]>([]);
  const [locked, setLocked] = useState<string | null>(null);
  const [entryType, setEntryType] = useState<"NOTE" | "TASK" | "CALL">("TASK");
  const [content, setContent] = useState("");

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const load = async () => {
    const res = await fetch("/api/crm/notes", { headers: authHeaders(), cache: "no-store" });
    const d = await res.json().catch(() => ({}));
    if (res.status === 403) {
      setLocked(d.detail || "Advanced CRM Team Collaboration requires Business or Agency.");
      return;
    }
    if (res.ok) {
      setLocked(null);
      setNotes(d.notes || []);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (locked) {
    return (
      <div className="rounded-2xl border border-amber-500/25 bg-[#0c1017] p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-slate-300">
          <Lock className="h-4 w-4 text-amber-400 shrink-0" />
          <span><strong>Team Notes &amp; Follow-up Tasks:</strong> {locked}</span>
        </div>
        <Link href="/app/subscription" className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white font-bold">
          Upgrade to Business
        </Link>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <CheckSquare className="h-4 w-4 text-emerald-400" /> Team Notes, Calls &amp; Follow-Up Tasks
        </h2>
      </div>
      <div className="flex flex-wrap gap-2">
        <select value={entryType} onChange={(e) => setEntryType(e.target.value as any)} className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white">
          <option value="TASK">Task</option>
          <option value="NOTE">Note</option>
          <option value="CALL">Call Log</option>
        </select>
        <input
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Add team follow-up task, call note, or prospect handoff..."
          className="flex-1 min-w-[220px] rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white"
        />
        <button
          type="button"
          onClick={async () => {
            if (!content.trim()) return;
            const res = await fetch("/api/crm/notes", {
              method: "POST",
              headers: authHeaders(),
              body: JSON.stringify({ entry_type: entryType, content }),
            });
            if (res.ok) {
              setContent("");
              await load();
            }
          }}
          className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold inline-flex items-center gap-1"
        >
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </div>

      <div className="space-y-1.5 max-h-52 overflow-y-auto">
        {notes.map((n) => (
          <div key={n.id} className="flex items-center justify-between gap-2 bg-white/[0.02] px-3 py-2 rounded-xl border border-white/5">
            <label className="flex items-center gap-2.5 cursor-pointer flex-1">
              <input
                type="checkbox"
                checked={Boolean(n.is_completed)}
                onChange={async () => {
                  await fetch("/api/crm/notes", {
                    method: "PATCH",
                    headers: authHeaders(),
                    body: JSON.stringify({ id: n.id, is_completed: !n.is_completed }),
                  });
                  await load();
                }}
                className="accent-emerald-500"
              />
              <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-bold text-slate-300">{n.entry_type}</span>
              <span className={n.is_completed ? "line-through text-slate-500" : "text-slate-200"}>{n.content}</span>
            </label>
            <span className="text-[10px] text-slate-500 shrink-0">{n.author_name || "Team"}</span>
          </div>
        ))}
        {notes.length === 0 && <div className="text-slate-500 text-[11px]">No team notes or tasks logged yet.</div>}
      </div>
    </div>
  );
}
