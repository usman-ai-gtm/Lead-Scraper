export default function GlobalLoading() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#06080d] text-slate-800 dark:text-slate-100 flex items-center justify-center p-6 transition-colors">
      <div className="flex flex-col items-center gap-3.5 text-center">
        <div className="h-11 w-11 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-600 flex items-center justify-center shadow-lg motion-safe:animate-pulse">
          <span className="text-xs font-black tracking-tighter text-white">U</span>
        </div>
        <div className="space-y-1">
          <div className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white">
            USMAN <span className="text-blue-500">AI GTM</span>
          </div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Loading B2B intelligence workspace...
          </p>
        </div>
      </div>
    </div>
  );
}
