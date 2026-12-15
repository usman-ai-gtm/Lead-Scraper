export default function GlobalLoading() {
  return (
    <div className="min-h-screen bg-[#06080d] flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-600 animate-pulse shadow-glow-sm" />
        <span className="text-xs font-medium text-slate-400 tracking-wide">Loading USMAN AI GTM...</span>
      </div>
    </div>
  );
}
