export default function WorkspaceLoading() {
  return (
    <div className="flex items-center justify-center min-h-[60vh] p-6">
      <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl border border-white/10 bg-[#0c1017]/90">
        <div className="h-4 w-4 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
        <span className="text-xs text-slate-300 font-medium">Loading workspace view...</span>
      </div>
    </div>
  );
}
