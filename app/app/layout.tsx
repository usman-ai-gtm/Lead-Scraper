"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { ForcedPasswordModal } from "@/components/auth/ForcedPasswordModal";
import { MapsJobProvider, useMapsJob } from "@/lib/maps-job-context";
import {
  LayoutDashboard, Search, Database, Download, Settings,
  Shield, Users2, SlidersHorizontal, Activity, LogOut,
  Menu, X, Sparkles, Bell, CheckCircle2, Mail, Send,
  Briefcase, History, CreditCard, Receipt, MessageCircle, AlertCircle, MapPin, RefreshCw, StopCircle,
  BarChart3, FileSignature, Layers, Lock, Building2, Split, GitBranch, Bot, Plug, MailCheck, MessageSquareWarning, Crown, FileSpreadsheet, Globe, CalendarClock
} from "lucide-react";

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

function MapsHeaderIndicator() {
  const { job, isRunning, cancelJob } = useMapsJob();
  if (!isRunning || !job) return null;
  return (
    <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-200">
      <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-400 shrink-0" />
      <Link href="/app/google-maps" className="font-semibold hover:underline truncate max-w-[180px]">
        Maps: {job.eligible_count}/{job.target_count} ({job.keyword})
      </Link>
      <button
        type="button"
        onClick={() => void cancelJob()}
        className="text-rose-300 hover:text-rose-200 flex items-center gap-0.5 font-bold cursor-pointer ml-1"
        title="Stop background Google Maps job"
      >
        <StopCircle className="h-3.5 w-3.5" />
        <span>Stop</span>
      </button>
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, activeWorkspace, workspaces, switchWorkspace, logout, isLocked, refreshUser } = useAuth();

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<
    Array<{
      id: number;
      title: string;
      message: string;
      type: string;
      category: string;
      is_read: boolean;
      link?: string | null;
      created_at: string;
    }>
  >([]);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [unreadPaymentRequestsCount, setUnreadPaymentRequestsCount] = useState(0);

  const loadNotifications = async () => {
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : null;
      if (!token) return;
      const res = await fetch("/api/notifications?limit=20", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
      setUnreadNotificationsCount(Number(data.unread_count || 0));
      setUnreadPaymentRequestsCount(Number(data.unread_payment_requests_count || 0));
    } catch {
      // silent background poll error
    }
  };

  const handleMarkNotificationsRead = async (ids?: number[]) => {
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : null;
      if (!token) return;
      const res = await fetch("/api/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(ids ? { notification_ids: ids } : {}),
      });
      if (res.ok) {
        const data = await res.json();
        setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
        setUnreadNotificationsCount(Number(data.unread_count || 0));
        setUnreadPaymentRequestsCount(Number(data.unread_payment_requests_count || 0));
      }
    } catch { }
  };

  const emailLower = String(user?.email || "").trim().toLowerCase();
  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";
  const isAdmin =
    isTrueMasterOwner ||
    user?.role === "ADMIN" ||
    [
      "transaction000501@gmail.com",
      "admin@usmanai.com",
      "mu0602503@gmail.com",
      "admin@usmangtm.com",
      "selftest_founder_2026@usmanai.com",
    ].includes(emailLower);

  // Strict Protected Route Guard: Non-authenticated visitors CANNOT access the dashboard (preserve deep-link destination via ?next=)
  useEffect(() => {
    if (!loading && !user) {
      const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : null;
      if (!token) {
        const dest =
          typeof window !== "undefined"
            ? `${window.location.pathname}${window.location.search}`
            : pathname;
        router.push(dest && dest !== "/app" ? `/login?next=${encodeURIComponent(dest)}` : "/login");
      }
    }
  }, [user, loading, router, pathname]);

  // Load initial notifications cleanly when session initializes (avoid spamming refreshUser on every navigation)
  useEffect(() => {
    if (user?.id) {
      void loadNotifications();
    }
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user?.id) return;
    // Bandwidth-safe notifications poll: 120s and skip hidden tabs so serverless DB can auto-suspend
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadNotifications();
    }, 120000);
    return () => clearInterval(interval);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Command palette keyboard shortcut (Ctrl+K or Cmd+K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const userPlanUpper = String((user as any)?.plan || "").toUpperCase();
  const hasAgencyAccess = isTrueMasterOwner || (userPlanUpper === "AGENCY" && (user as any)?.features?.team_workspaces !== false);
  const hasDistributorAccess =
    isTrueMasterOwner ||
    Boolean((user as any)?.features?.lead_distribution) ||
    Boolean((user as any)?.features?.lead_distribution_studio);

  // Client Navigation Items (Streamlined & strictly entitlement-gated)
  const clientNav: NavItem[] = [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Business Profile", href: "/app/business-profile", icon: Briefcase },
    { name: "Find Leads", href: "/app/leads", icon: Search },
    { name: "Google Maps Leads", href: "/app/google-maps", icon: MapPin },
    { name: "Saved Leads", href: "/app/saved-leads", icon: Database },
    { name: "Search History", href: "/app/history", icon: History },
    { name: "CRM Pipeline", href: "/app/crm", icon: Layers },
    { name: "AI GTM Autopilot", href: "/app/autopilot", icon: Bot },
    { name: "Automation Center", href: "/app/automation", icon: RefreshCw },
    { name: "Visual Workflows", href: "/app/workflows", icon: GitBranch },
    { name: "AI Agent Builder", href: "/app/agents", icon: Bot },
    { name: "Review Intelligence", href: "/app/review-intelligence", icon: MessageSquareWarning },
    { name: "Email Accounts", href: "/app/accounts", icon: Mail },
    { name: "Gmail Health", href: "/app/gmail-health", icon: MailCheck },
    { name: "Cold Email", href: "/app/outreach", icon: Send },
    { name: "Signature Studio", href: "/app/signatures", icon: FileSignature },
    ...(hasDistributorAccess ? [{ name: "Lead Distributor", href: "/app/admin/lead-distribution", icon: Split }] : []),
    { name: "Integrations & API", href: "/app/integrations", icon: Plug },
    ...(hasAgencyAccess ? [{ name: "Agency Workspaces", href: "/app/workspaces", icon: Building2 }] : []),
    { name: "Analytics", href: "/app/analytics", icon: BarChart3 },
    { name: "AI Assistant", href: "/app/assistant", icon: MessageCircle },
    { name: "Usage & Subscription", href: "/app/subscription", icon: CreditCard },
    ...(!isTrueMasterOwner && (user as any)?.features?.google_maps_research_studio
      ? [{ name: "Google Maps Research Studio", href: "/app/admin/maps-research", icon: MapPin }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.business_contact_enrichment_studio
      ? [{ name: "Business Contact Enrichment Studio", href: "/app/admin/business-enrichment", icon: Building2 }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.linkedin_research_studio
      ? [{ name: "LinkedIn Research Studio", href: "/app/admin/linkedin-research", icon: Users2 }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.linkedin_profile_enrichment
      ? [{ name: "LinkedIn Profile Enrichment", href: "/app/admin/linkedin-enrichment", icon: Database }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.whatsapp_contacts_management
      ? [{ name: "Google Contacts Management Studio", href: "/app/admin/whatsapp-contacts", icon: MessageCircle }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.software_buyer_discovery
      ? [{ name: "Software Buyer Discovery Studio", href: "/app/admin/buyer-discovery", icon: Briefcase }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.all_other_resources_research
      ? [{ name: "All Other Resources", href: "/app/admin/other-resources", icon: Globe }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.google_sheets_mail_merge
      ? [{ name: "Google Sheets Mail Merge", href: "/app/admin/mail-merge", icon: FileSpreadsheet }]
      : []),
    ...(!isTrueMasterOwner && (user as any)?.features?.daily_mail_merge_manager
      ? [{ name: "Daily Mail Merge Manager", href: "/app/admin/daily-mail-merge", icon: CalendarClock }]
      : []),
  ];

  // Research Tools (strictly Master Owner)
  const ownerResearchNav: NavItem[] = isTrueMasterOwner
    ? [
      { name: "Business Contact Enrichment Studio", href: "/app/admin/business-enrichment", icon: Building2 },
      { name: "Google Maps Research Studio", href: "/app/admin/maps-research", icon: MapPin },
      { name: "LinkedIn Research Studio", href: "/app/admin/linkedin-research", icon: Users2 },
      { name: "LinkedIn Profile Enrichment", href: "/app/admin/linkedin-enrichment", icon: Database },
      { name: "Google Contacts Management Studio", href: "/app/admin/whatsapp-contacts", icon: MessageCircle },
      { name: "Software Buyer Discovery Studio", href: "/app/admin/buyer-discovery", icon: Briefcase },
      { name: "All Other Resources", href: "/app/admin/other-resources", icon: Globe },
      { name: "Google Sheets Mail Merge", href: "/app/admin/mail-merge", icon: FileSpreadsheet },
      { name: "Daily Mail Merge Manager", href: "/app/admin/daily-mail-merge", icon: CalendarClock },
    ]
    : [];

  // Admin Governance (Strictly Master Owner Exclusive — Part 2B)
  const adminNav: NavItem[] = isTrueMasterOwner
    ? [
      { name: "Client Accounts", href: "/app/admin/clients", icon: Users2 },
      { name: "Payments", href: "/app/admin/payments", icon: Receipt },
      { name: "API & Health Monitor", href: "/app/admin/providers", icon: SlidersHorizontal },
      { name: "Private Features", href: "/app/admin/private-features", icon: Shield },
      { name: "48h Free Leads", href: "/app/admin/free-48h", icon: Sparkles },
      { name: "DB Usage & Quotas", href: "/app/admin/database-usage", icon: Database },
      { name: "System Usage", href: "/app/admin", icon: Activity },
    ]
    : [];

  const searchShortcuts = [
    { title: "Dashboard Overview", subtitle: "Command center and real workspace metrics", url: "/app", badge: "DASHBOARD" },
    { title: "Business Profile", subtitle: "Voice and text business setup wizard for smart matching", url: "/app/business-profile", badge: "PROFILE" },
    { title: "AI GTM Autopilot", subtitle: "End-to-end campaign planning, website audits, scoring, replies & daily report", url: "/app/autopilot", badge: "AUTOPILOT" },
    { title: "Automation Control Center", subtitle: "Unified GTM pipeline queue, strict email verification & campaign approvals", url: "/app/automation", badge: "AUTOMATION" },
    { title: "Find Leads", subtitle: "Extract public commercial contacts across countries & cities", url: "/app/leads", badge: "SEARCH" },
    { title: "Google Maps Leads", subtitle: "Live local Places search with website email & phone extraction", url: "/app/google-maps", badge: "MAPS" },
    { title: "Saved Leads", subtitle: "Manage saved leads, dynamic sources, dates, and private data", url: "/app/saved-leads", badge: "SAVED" },
    { title: "Search History", subtitle: "Reopen past search snapshots cleanly organized by date & time", url: "/app/history", badge: "HISTORY" },
    { title: "Email Accounts", subtitle: "Connect Gmail OAuth account for cold email outreach", url: "/app/accounts", badge: "GMAIL" },
    { title: "Cold Email Outreach", subtitle: "Dispatch personalized business emails via connected Gmail API", url: "/app/outreach", badge: "OUTREACH" },
    { title: "Lead Distributor", subtitle: "Split verified email leads cleanly across outbound sender accounts", url: "/app/admin/lead-distribution", badge: "WORKSPACE" },
    { title: "AI Assistant", subtitle: "Multilingual B2B sales and growth consultation", url: "/app/assistant", badge: "ASSISTANT" },
    { title: "Usage & Subscription", subtitle: "Active plan details, quotas, expiry countdown & upgrades", url: "/app/subscription", badge: "BILLING" },
    ...(isTrueMasterOwner ? [
      { title: "Business Contact Enrichment Studio", subtitle: "Research Tools: Enrich 30k+ Google Maps URLs via official website crawl & verification", url: "/app/admin/business-enrichment", badge: "OWNER TOOL" },
      { title: "Google Maps Research Studio", subtitle: "Research Tools: Keyword automation & full Maps URL collector", url: "/app/admin/maps-research", badge: "OWNER TOOL" },
      { title: "LinkedIn Research Studio", subtitle: "Research Tools (Module A): Discover indexed linkedin.com/in/ URLs via search operators", url: "/app/admin/linkedin-research", badge: "OWNER TOOL" },
      { title: "LinkedIn Profile Enrichment", subtitle: "Research Tools (Module B): Authorized profile metadata, company email & MX enrichment", url: "/app/admin/linkedin-enrichment", badge: "OWNER TOOL" },
      { title: "Google Contacts Management Studio", subtitle: "Research Tools: Google Contacts CSV/XLSX organizer, source sync & GTM IDs", url: "/app/admin/whatsapp-contacts", badge: "OWNER TOOL" },
      { title: "Software Buyer Discovery Studio", subtitle: "Research Tools: Discover SaaS buyers, investors & software houses with Buyer CRM", url: "/app/admin/buyer-discovery", badge: "OWNER TOOL" },
      { title: "All Other Resources", subtitle: "Research Tools: Public business discovery across Google Search & social platforms", url: "/app/admin/other-resources", badge: "OWNER TOOL" },
      { title: "Google Sheets Mail Merge", subtitle: "Research Tools: Transactional CUT into Google Sheets for Gmail Mail Merge", url: "/app/admin/mail-merge", badge: "OWNER TOOL" },
      { title: "Daily Mail Merge Manager", subtitle: "Research Tools: Daily/Weekly/Date-Range PKT Mail Merge Scheduler with 1-by-1 Approval", url: "/app/admin/daily-mail-merge", badge: "OWNER TOOL" },
      { title: "Client Accounts", subtitle: "Manage client workspaces, Monthly/Yearly plans, and limits", url: "/app/admin/clients", badge: "OWNER ADMIN" },
      { title: "Payments & Bank Verification", subtitle: "Configure Easypaisa, JazzCash, Meezan, Binance, Payoneer & approve proofs", url: "/app/admin/payments", badge: "OWNER ADMIN" },
      { title: "Google OAuth & Bonus Time", subtitle: "Shared OAuth config, custom JSON review, and Gmail setup time bonuses", url: "/app/admin/integrations/google", badge: "OWNER ADMIN" },
      { title: "API & Health Monitor", subtitle: "Manage provider keys & automated health monitoring schedules", url: "/app/admin/providers", badge: "OWNER ADMIN" },
      { title: "DB Usage & Quotas", subtitle: "Neon quota monitor, HTTP 402 circuit breaker & compliant project routing", url: "/app/admin/database-usage", badge: "OWNER ADMIN" },
      { title: "System Usage & Telemetry", subtitle: "Database metrics and live serverless activity", url: "/app/admin", badge: "OWNER ADMIN" },
    ] : [])
  ];

  const filteredShortcuts = searchQuery.trim()
    ? searchShortcuts.filter((s) =>
      s.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.subtitle.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.badge.toLowerCase().includes(searchQuery.toLowerCase())
    )
    : searchShortcuts;

  if (loading) {
    return (
      <div className="min-h-screen bg-[#07090e] flex flex-col items-center justify-center text-slate-300 px-4">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-600 shadow-glow-sm mb-3 motion-safe:animate-pulse">
          <Sparkles className="h-5 w-5 text-white" />
        </div>
        <div className="text-sm font-extrabold tracking-tight text-white mb-1">
          USMAN <span className="text-blue-500">AI GTM</span>
        </div>
        <div className="h-5 w-5 animate-spin motion-reduce:animate-none rounded-full border-2 border-blue-500 border-t-transparent my-2" />
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Verifying secure workspace session...</p>
      </div>
    );
  }

  if (!user && (typeof window !== "undefined" && !localStorage.getItem("usman_gtm_token"))) {
    return (
      <div className="min-h-screen bg-[#07090e] flex flex-col items-center justify-center text-slate-300">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-purple-500 border-t-transparent mb-4" />
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Redirecting to login...</p>
      </div>
    );
  }

  return (
    <MapsJobProvider>
      <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col md:flex-row antialiased">
        {/* SIDEBAR (Desktop) */}
        <aside className="hidden md:flex w-64 flex-col justify-between border-r border-white/[0.08] bg-[#090d16] p-4 shrink-0 h-screen sticky top-0 overflow-y-auto select-none">
          <div>
            {/* Brand Logo */}
            <Link href="/app" className="flex items-center gap-3 px-2 py-3 mb-6 group">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-600 shadow-glow-sm">
                <Sparkles className="h-4 w-4 text-white" />
              </div>
              <div className="flex flex-col">
                <span className="text-base font-bold tracking-tight text-white flex items-center gap-1">
                  USMAN <span className="text-blue-500 font-extrabold">AI GTM</span>
                </span>
                <span className="text-[9px] uppercase tracking-wider text-slate-400">B2B Lead Engine</span>
              </div>
            </Link>

            {/* Client Navigation Header */}
            <div className="px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Workspace Tools
            </div>

            {/* Client Nav List (8 Items) */}
            <nav className="space-y-1">
              {clientNav.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.href;
                const isLockedFeature = isLocked && ["/app/leads", "/app/google-maps", "/app/saved-leads", "/app/history", "/app/accounts", "/app/outreach"].includes(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-all ${isActive
                      ? "bg-blue-600 text-white shadow-glow-sm font-bold"
                      : "text-slate-400 hover:text-white hover:bg-white/[0.04]"
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <Icon className={`h-4 w-4 ${isActive ? "text-white" : "text-slate-400"}`} />
                      <span>{item.name}</span>
                    </div>
                    {item.href === "/app/google-maps" && !isLockedFeature && (
                      <span
                        className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${isAdmin || (Boolean(user?.google_maps_enabled) && user?.features?.google_maps !== false)
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                          : "bg-slate-800 text-slate-400 border-white/10"
                          }`}
                      >
                        {isAdmin || (Boolean(user?.google_maps_enabled) && user?.features?.google_maps !== false)
                          ? "Maps"
                          : "Upgrade"}
                      </span>
                    )}
                    {isLockedFeature && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
                        🔒 <span className="text-[9px] font-bold">LOCKED</span>
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>

            {/* Admin Navigation (Strictly Master Owner Only — Part 2B) */}
            {isTrueMasterOwner && (
              <div className="mt-6 pt-4 border-t border-white/[0.08]">
                <div className="px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-rose-400 flex items-center justify-between">
                  <span>Admin Governance</span>
                  <span className="text-[9px] bg-rose-500/20 text-rose-300 px-1.5 py-0.5 rounded font-mono">OWNER</span>
                </div>
                <nav className="space-y-1">
                  {adminNav.map((item) => {
                    const Icon = item.icon;
                    const isActive = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all ${isActive
                          ? "bg-rose-600/30 text-rose-300 border border-rose-500/40 font-bold"
                          : "text-slate-400 hover:text-rose-200 hover:bg-rose-500/[0.06]"
                          }`}
                      >
                        <Icon className={`h-4 w-4 ${isActive ? "text-rose-300" : "text-slate-400"}`} />
                        <span className="flex-1">{item.name}</span>
                        {item.href === "/app/admin/payments" && unreadPaymentRequestsCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-black text-[10px] font-black">
                            {unreadPaymentRequestsCount}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </nav>

                {isTrueMasterOwner && ownerResearchNav.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-emerald-500/20">
                    <div className="px-3 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400 flex items-center justify-between">
                      <span>Research Tools</span>
                      <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded font-mono">OWNER</span>
                    </div>
                    <nav className="space-y-1">
                      {ownerResearchNav.map((item) => {
                        const Icon = item.icon;
                        const isActive = pathname === item.href;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all ${isActive
                              ? "bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 font-bold"
                              : "text-slate-400 hover:text-emerald-200 hover:bg-emerald-500/[0.06]"
                              }`}
                          >
                            <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-emerald-300" : "text-slate-400"}`} />
                            <span className="flex-1 leading-tight">{item.name}</span>
                          </Link>
                        );
                      })}
                    </nav>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom User & Logout Area */}
          <div className="pt-4 border-t border-white/[0.08] space-y-1">
            <div className="px-3 py-2 text-xs flex items-center justify-between text-slate-400">
              <span className="truncate max-w-[140px] font-medium text-slate-300">{user?.full_name || "User"}</span>
              <span className="text-[10px] uppercase font-bold text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded">
                {user?.role || "CLIENT"}
              </span>
            </div>

            <button
              onClick={logout}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-rose-400/80 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* MAIN CONTENT AREA */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* TOP BAR */}
          <header className="h-16 border-b border-white/[0.08] bg-[#080c14]/90 backdrop-blur-xl px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-40">
            <div className="flex items-center gap-3 flex-1 max-w-md">
              {/* Mobile menu trigger */}
              <button
                onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
                className="md:hidden p-2 text-slate-400 hover:text-white"
              >
                <Menu className="h-5 w-5" />
              </button>

              {/* Universal Command Palette Trigger (Ctrl+K) */}
              <button
                onClick={() => setCommandPaletteOpen(true)}
                className="w-full flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-xs text-slate-400 hover:border-blue-500/40 hover:text-slate-200 transition-all"
              >
                <span className="flex items-center gap-2">
                  <Search className="h-3.5 w-3.5 text-slate-500" />
                  <span>Search leads, tools, settings...</span>
                </span>
                <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono text-slate-400">
                  Ctrl K
                </kbd>
              </button>
            </div>

            {/* Right Top Bar Controls */}
            <div className="flex items-center gap-3">
              <MapsHeaderIndicator />
              {/* Workspace Indicator */}
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl border border-white/10 bg-white/[0.02] text-xs">
                <span className="text-slate-400">Workspace:</span>
                <span className="text-white font-semibold">{activeWorkspace?.name || `Client #${user?.workspace_id || 1}`}</span>
              </div>

              {/* Real DB Notifications Popover */}
              <div className="relative">
                <button
                  onClick={() => {
                    const next = !notificationsOpen;
                    setNotificationsOpen(next);
                    if (next) void loadNotifications();
                  }}
                  className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/5 relative cursor-pointer"
                  aria-label="Notifications"
                >
                  <Bell className="h-4 w-4" />
                  {unreadNotificationsCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                      {unreadNotificationsCount > 99 ? "99+" : unreadNotificationsCount}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-white/10 bg-[#0c121e] p-4 shadow-glass z-50">
                    <div className="flex items-center justify-between border-b border-white/[0.08] pb-2 mb-3">
                      <span className="text-xs font-bold text-white uppercase tracking-wider">
                        Notifications ({unreadNotificationsCount} Unread)
                      </span>
                      {unreadNotificationsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkNotificationsRead()}
                          className="text-[10px] font-bold text-blue-400 hover:text-blue-300 cursor-pointer"
                        >
                          Mark All Read
                        </button>
                      )}
                    </div>
                    <div className="space-y-2 max-h-80 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <p className="text-[11px] text-slate-400 py-3 text-center">
                          No notifications yet. Payment proofs, plan activations, and expiry alerts appear here automatically.
                        </p>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            onClick={() => {
                              if (!n.is_read) void handleMarkNotificationsRead([n.id]);
                              if (n.link) {
                                setNotificationsOpen(false);
                                router.push(n.link);
                              }
                            }}
                            className={`p-2.5 rounded-xl border transition-all cursor-pointer ${n.is_read
                              ? "bg-white/[0.015] border-white/[0.04]"
                              : "bg-blue-500/10 border-blue-500/30 hover:bg-blue-500/15"
                              }`}
                          >
                            <div className="flex justify-between items-start gap-2 mb-1">
                              <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                                {!n.is_read && <span className="h-2 w-2 rounded-full bg-blue-400 shrink-0" />}
                                <span>{n.title}</span>
                              </span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {new Date(n.created_at).toLocaleDateString()}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300 leading-relaxed">{n.message}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* User Profile Capsule (Dark Mode Only) */}
              <Link
                href="/app/settings"
                className="flex items-center gap-2 pl-2 pr-3 py-1 rounded-xl bg-white/[0.04] border border-white/[0.08] hover:border-white/20 transition-all"
              >
                <div className="h-6 w-6 rounded-lg bg-blue-600 flex items-center justify-center text-xs font-bold text-white">
                  {user?.full_name ? user.full_name[0].toUpperCase() : "U"}
                </div>
                <span className="text-xs font-semibold text-slate-200 hidden sm:inline">
                  {user?.full_name || "Account"}
                </span>
              </Link>
            </div>
          </header>

          {/* ACTIVE 48-HOUR FREE TRIAL PROGRESS BANNER */}
          {!isLocked && (user as any)?.trial_48h?.isActive && (
            <div className="bg-gradient-to-r from-sky-500/15 via-indigo-500/15 to-emerald-500/15 border-b border-sky-500/30 px-4 py-2.5 sm:px-6 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2.5 text-sky-200">
                <Sparkles className="h-4 w-4 text-sky-400 shrink-0" />
                <span>
                  <strong>48-Hour Trial Active (Day {(user as any).trial_48h.windowNumber}/2):</strong>{" "}
                  Maps {(user as any).trial_48h.windowNumber === 1 ? `${(user as any).trial_48h.day1MapsUsed}/5` : `${(user as any).trial_48h.day2MapsUsed}/10`} ·{" "}
                  Find Leads {(user as any).trial_48h.windowNumber === 1 ? `${(user as any).trial_48h.day1FindUsed}/5` : `${(user as any).trial_48h.day2FindUsed}/10`} ·{" "}
                  {(user as any).trial_48h.totalRemaining}/30 leads total remaining · Expires{" "}
                  {new Date((user as any).trial_48h.expiresAt).toLocaleString()}
                </span>
              </div>
              <Link
                href="/app/subscription"
                className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-[11px] shrink-0"
              >
                Upgrade Plan
              </Link>
            </div>
          )}

          {/* LOCKED ACCOUNT / PREVIEW MODE BANNER */}
          {isLocked && (
            <div className="bg-gradient-to-r from-amber-500/20 via-orange-500/20 to-amber-500/20 border-b border-amber-500/40 px-4 py-3 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 text-amber-200">
                <span className="text-base">🔒</span>
                <span>
                  {((user as any)?.account_type === "FREE_PREVIEW" || user?.status === "PREVIEW_ONLY") && !(user as any)?.trial_48h?.isExpired ? (
                    <strong>FREE PREVIEW ACCOUNT — Explore the software before purchasing. Contact the Owner to unlock your 48-hour trial or full subscription.</strong>
                  ) : user?.status === "EXPIRED" || (user as any)?.trial_48h?.isExpired ? (
                    <strong>Your subscription / 48-hour trial has expired. Upgrade or contact the Owner to continue (your history remains preserved).</strong>
                  ) : (
                    <strong>Your account is currently locked. Visit Usage &amp; Subscription or contact the Owner to activate Starter, Professional, Business, or Agency.</strong>
                  )}
                </span>
              </div>
              <a
                href={`https://wa.me/923174383702?text=Hello%20Usman%2C%20I%20want%20to%20activate%20my%20subscription%20for%20user:%20${encodeURIComponent((user as any)?.username || user?.email || "")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md transition-all shrink-0 cursor-pointer"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>Contact Owner on WhatsApp (+923174383702)</span>
              </a>
            </div>
          )}

          {/* PAGE CONTENT */}
          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
            {children}
          </main>
        </div>

        {/* MANDATORY FIRST-LOGIN PASSWORD ROTATION MODAL */}
        <ForcedPasswordModal />

        {/* COMMAND PALETTE MODAL (Ctrl + K) */}
        {commandPaletteOpen && (
          <div className="fixed inset-0 z-50 flex items-start justify-center pt-24 px-4 bg-black/70 backdrop-blur-md">
            <div className="w-full max-w-xl rounded-2xl border border-white/20 bg-[#0c121e] shadow-2xl p-4">
              <div className="flex items-center gap-3 border-b border-white/10 pb-3 mb-3">
                <Search className="h-5 w-5 text-blue-400 shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search leads, exports, settings..."
                  className="w-full bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
                />
                <button
                  onClick={() => setCommandPaletteOpen(false)}
                  className="text-xs text-slate-500 hover:text-white px-2 py-1 rounded bg-white/5"
                >
                  ESC
                </button>
              </div>

              <div className="max-h-80 overflow-y-auto space-y-1">
                {filteredShortcuts.length > 0 ? (
                  filteredShortcuts.map((item, idx) => (
                    <div
                      key={idx}
                      onClick={() => {
                        setCommandPaletteOpen(false);
                        router.push(item.url);
                      }}
                      className="flex items-center justify-between p-3 rounded-xl hover:bg-white/[0.06] cursor-pointer transition-all"
                    >
                      <div>
                        <div className="text-xs font-bold text-white">{item.title}</div>
                        <div className="text-[11px] text-slate-400">{item.subtitle}</div>
                      </div>
                      {item.badge && (
                        <span className="text-[10px] font-semibold text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20">
                          {item.badge}
                        </span>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-xs text-slate-500">
                    No actions found for &quot;{searchQuery}&quot;.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* MOBILE DRAWER */}
        {mobileSidebarOpen && (
          <div className="fixed inset-0 z-50 md:hidden bg-black/80 backdrop-blur-sm flex">
            <div className="w-72 bg-[#090d16] h-full overflow-y-auto overscroll-contain p-4 flex flex-col justify-between gap-6">
              <div>
                <div className="flex justify-between items-center mb-6">
                  <span className="text-lg font-bold text-white">USMAN AI GTM</span>
                  <button onClick={() => setMobileSidebarOpen(false)} className="p-1 text-slate-400">
                    <X className="h-6 w-6" />
                  </button>
                </div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">Workspace Tools</div>
                <nav className="space-y-1">
                  {clientNav.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileSidebarOpen(false)}
                      className="block px-3 py-2 text-xs font-semibold text-slate-300 hover:text-white rounded-lg hover:bg-white/5"
                    >
                      {item.name}
                    </Link>
                  ))}
                </nav>

                {isTrueMasterOwner && (
                  <div className="mt-6 pt-4 border-t border-white/[0.08]">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-rose-400 mb-2">Admin Governance</div>
                    <nav className="space-y-1">
                      {adminNav.map((item) => (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMobileSidebarOpen(false)}
                          className="block px-3 py-2 text-xs font-semibold text-slate-300 hover:text-white rounded-lg hover:bg-white/5"
                        >
                          {item.name}
                        </Link>
                      ))}
                    </nav>
                    {isTrueMasterOwner && ownerResearchNav.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-emerald-500/20">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 mb-2">Research Tools (Owner)</div>
                        <nav className="space-y-1">
                          {ownerResearchNav.map((item) => (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={() => setMobileSidebarOpen(false)}
                              className="block px-3 py-2 text-xs font-semibold text-emerald-300 hover:text-white rounded-lg hover:bg-emerald-500/10"
                            >
                              {item.name}
                            </Link>
                          ))}
                        </nav>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <button
                onClick={logout}
                className="py-2.5 text-xs text-rose-400 font-bold bg-rose-500/10 rounded-xl"
              >
                Sign Out
              </button>
            </div>
          </div>
        )}
      </div>
    </MapsJobProvider>
  );
}
