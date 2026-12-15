export default function WorkspaceLoading() {
  return (
    <div className="flex items-center justify-center min-h-[60vh] p-6">
      <div className="flex flex-col sm:flex-row items-center gap-3 px-5 py-3.5 rounded-2xl border border-slate-200 dark:border-white/10 bg-white/90 dark:bg-[#0c1017]/90 shadow-sm">
        <div className="h-5 w-5 rounded-full border-2 border-blue-500 border-t-transparent animate-spin motion-reduce:animate-none" />
        <div className="flex flex-col text-center sm:text-left">
          <span className="text-xs font-bold tracking-tight text-slate-900 dark:text-white">
            USMAN AI GTM
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Loading workspace module...
          </span>
        </div>
      </div>
    </div>
  );
}
