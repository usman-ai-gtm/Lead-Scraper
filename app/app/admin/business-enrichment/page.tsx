"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  parseEnrichmentFileClient,
  ParsedEnrichmentImportSummary,
} from "@/lib/enrichment-import-parser";
import {
  ENRICHMENT_FILTERS,
  EnrichmentFilterKey,
} from "@/lib/enrichment-filters";
import { buildEnrichmentXlsxUint8Array } from "@/lib/enrichment-xlsx";
import {
  Building2,
  Upload,
  Download,
  Play,
  Pause,
  Square,
  RotateCcw,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Lock,
  Chrome,
  Copy,
  Eye,
  EyeOff,
  Search,
  Trash2,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  History,
  FileSpreadsheet,
  ShieldCheck,
  X,
  FileText,
  Sparkles,
  MessageSquareWarning,
  Archive,
  FolderOpen,
  Terminal,
} from "lucide-react";

function computeWorkerBadge(activeBatch: any, workerStatus: any): {
  label: string;
  color: string;
} {
  const hbIso = workerStatus?.last_heartbeat_at;
  if (!hbIso) {
    return {
      label: "Worker Not Connected",
      color: "text-slate-300 bg-slate-800/70 border-slate-700",
    };
  }
  const ageMs = Date.now() - new Date(hbIso).getTime();
  if (ageMs > 45000) {
    return {
      label: "Worker Not Connected",
      color: "text-slate-300 bg-slate-800/70 border-slate-700",
    };
  }
  if (workerStatus?.worker_status === "DISCONNECTED") {
    return {
      label: "Worker Not Connected",
      color: "text-slate-300 bg-slate-800/70 border-slate-700",
    };
  }
  if (workerStatus?.worker_status === "CAPTCHA_PAUSED") {
    return {
      label: "CAPTCHA / Human Check Needed",
      color: "text-rose-300 bg-rose-500/15 border-rose-500/40",
    };
  }
  if (activeBatch?.status === "RUNNING") {
    const activeCnt = Number(workerStatus?.active_workers || 0);
    return {
      label: activeCnt > 0 ? `Running (${activeCnt} active)` : "Connected · Running",
      color: "text-emerald-300 bg-emerald-500/15 border-emerald-500/40",
    };
  }
  if (activeBatch?.status === "PAUSED") {
    return {
      label: "Connected · Paused",
      color: "text-amber-300 bg-amber-500/15 border-amber-500/40",
    };
  }
  return {
    label: "Connected (Idle)",
    color: "text-sky-300 bg-sky-500/15 border-sky-500/40",
  };
}

function EmailBadge({ status }: { status?: string }) {
  const s = String(status || "Missing");
  if (s === "Domain/MX-checked") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
        <ShieldCheck className="h-3 w-3" /> {s}
      </span>
    );
  }
  if (s === "Source-confirmed" || s === "Syntax-valid" || s === "Found") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30">
        {s}
      </span>
    );
  }
  if (s === "Unverified" || s === "Invalid") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
        {s}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-400">
      Missing
    </span>
  );
}

export default function BusinessContactEnrichmentStudioPage() {
  const { user, loading: authLoading } = useAuth();

  const [initialLoading, setInitialLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [batches, setBatches] = useState<any[]>([]);
  const [activeBatch, setActiveBatch] = useState<any>(null);
  const [recoverableBatch, setRecoverableBatch] = useState<any>(null);
  const [filterCounts, setFilterCounts] = useState<Record<string, number>>({});
  const [items, setItems] = useState<any[]>([]);
  const [importErrorsPreview, setImportErrorsPreview] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, page_size: 50, total_matching: 0, total_pages: 1 });

  const [workerStatus, setWorkerStatus] = useState<any>(null);
  const [workerToken, setWorkerToken] = useState("");
  const [showLaunchCmd, setShowLaunchCmd] = useState(false);
  const [localWorkerDir, setLocalWorkerDir] = useState("F:\\LUXURY DASHBOARD\\LUXURY DASHBOARD\\local-maps-agent");
  const [workerDirInput, setWorkerDirInput] = useState("F:\\LUXURY DASHBOARD\\LUXURY DASHBOARD\\local-maps-agent");
  const [savingWorkerDir, setSavingWorkerDir] = useState(false);
  const [mapsStudioSummary, setMapsStudioSummary] = useState<{ sessions_count: number; keywords_count: number; urls_count: number }>({
    sessions_count: 0,
    keywords_count: 0,
    urls_count: 0,
  });
  const [backups, setBackups] = useState<any[]>([]);

  // Filter & Search state
  const [activeFilter, setActiveFilter] = useState<EnrichmentFilterKey>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [jobStatusFilter, setJobStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Import state
  const [showUploadPanel, setShowUploadPanel] = useState(true);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsedImport, setParsedImport] = useState<ParsedEnrichmentImportSummary | null>(null);
  const [batchName, setBatchName] = useState("");
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);

  // Worker settings (3-Speed Presets: SLOW=1, BALANCED=3 default, FAST=5)
  const [speedMode, setSpeedMode] = useState<"SLOW" | "BALANCED" | "FAST">("BALANCED");
  const [concurrencyLimit, setConcurrencyLimit] = useState(3);
  const [delayMs, setDelayMs] = useState(1500);
  const [maxRetries, setMaxRetries] = useState(2);

  // Detail & Export & Reset & Delete Modal state
  const [detailItem, setDetailItem] = useState<any>(null);
  const [detailSubject, setDetailSubject] = useState("");
  const [detailBody, setDetailBody] = useState("");
  const [savingEmailDraft, setSavingEmailDraft] = useState(false);
  const [exportingLabel, setExportingLabel] = useState("");
  const [exportProgress, setExportProgress] = useState("");
  const [cloudWorking, setCloudWorking] = useState(false);
  const [generatingEmails, setGeneratingEmails] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [resetTargetBatch, setResetTargetBatch] = useState<any>(null);
  const [resetConfirmText, setResetConfirmText] = useState("");
  const [deleteTargetBatch, setDeleteTargetBatch] = useState<any>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  const hasLoadedRef = useRef(false);
  const queryRef = useRef({
    batchId: undefined as string | undefined,
    filter: "all" as EnrichmentFilterKey,
    search: "",
    jobStatus: "ALL",
    page: 1,
    pageSize: 50,
  });

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadStudio = async (
    opts?: {
      batchId?: string;
      filter?: EnrichmentFilterKey;
      search?: string;
      jobStatus?: string;
      page?: number;
      pageSize?: number;
    },
    silent = false
  ) => {
    if (!silent) setInitialLoading(true);
    try {
      const next = {
        batchId: opts?.batchId !== undefined ? opts.batchId : queryRef.current.batchId,
        filter: opts?.filter !== undefined ? opts.filter : queryRef.current.filter,
        search: opts?.search !== undefined ? opts.search : queryRef.current.search,
        jobStatus: opts?.jobStatus !== undefined ? opts.jobStatus : queryRef.current.jobStatus,
        page: opts?.page !== undefined ? opts.page : queryRef.current.page,
        pageSize: opts?.pageSize !== undefined ? opts.pageSize : queryRef.current.pageSize,
      };
      queryRef.current = next;

      const params = new URLSearchParams({
        filter: next.filter,
        page: String(next.page),
        page_size: String(next.pageSize),
        job_status: next.jobStatus,
      });
      if (next.batchId) params.set("batch_id", next.batchId);
      if (next.search) params.set("search", next.search);

      const res = await fetch(`/api/admin/enrichment/batches?${params.toString()}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });

      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        if (!silent) setError(data.detail || "Failed to load Business Contact Enrichment Studio");
        return;
      }

      setBatches(data.batches || []);
      setActiveBatch(data.active_batch || null);
      setRecoverableBatch(data.recoverable_batch || null);
      setFilterCounts(data.filter_counts || {});
      setItems(data.items || []);
      setImportErrorsPreview(data.import_errors_preview || []);
      if (data.pagination) setPagination(data.pagination);
      if (data.worker_status) setWorkerStatus(data.worker_status);
      if (data.worker_token) setWorkerToken(data.worker_token);
      if (data.local_worker_dir) {
        setLocalWorkerDir(data.local_worker_dir);
        if (!silent) setWorkerDirInput(data.local_worker_dir);
      }
      if (data.maps_studio_summary) setMapsStudioSummary(data.maps_studio_summary);
      if (Array.isArray(data.backups)) setBackups(data.backups);

      if (data.active_batch) {
        queryRef.current.batchId = data.active_batch.id;
        if (!silent) {
          const sm = String(data.active_batch.speed_mode || "").toUpperCase();
          setSpeedMode(sm === "SLOW" ? "SLOW" : sm === "FAST" ? "FAST" : "BALANCED");
          setConcurrencyLimit(Number(data.active_batch.concurrency_limit || 3));
          setDelayMs(Number(data.active_batch.delay_ms || 1500));
          setMaxRetries(Number(data.active_batch.max_retries ?? 2));
          setShowUploadPanel(false);
        }
      }
    } catch (e: any) {
      if (!silent) setError(e?.message || "Failed to connect to Enrichment Studio backend");
    } finally {
      if (!silent) setInitialLoading(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    const hasAccess = isTrueMasterOwner || Boolean((user as any)?.features?.business_contact_enrichment_studio);
    if (!hasAccess) {
      setForbidden(true);
      setInitialLoading(false);
      return;
    }
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadStudio(undefined, false);
    }
  }, [authLoading, user?.id, isTrueMasterOwner]);

  const activeBatchStatus = String(activeBatch?.status || "").toUpperCase();
  useEffect(() => {
    const hasAccess = isTrueMasterOwner || Boolean((user as any)?.features?.business_contact_enrichment_studio);
    if (initialLoading || forbidden || !hasAccess) return;
    // Bandwidth-safe polling: 8s while RUNNING, 60s when idle/paused (prevents Neon egress exhaustion)
    const pollMs = activeBatchStatus === "RUNNING" ? 8000 : 60000;
    const t = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden && !importing) {
        void loadStudio(undefined, true);
      }
    }, pollMs);
    return () => clearInterval(t);
  }, [initialLoading, forbidden, isTrueMasterOwner, importing, activeBatchStatus]);

  const handleFileChange = async (file: File | null) => {
    setError("");
    setSuccess("");
    setSelectedFile(file);
    setParsedImport(null);
    if (!file) return;
    try {
      const parsed = await parseEnrichmentFileClient(file);
      setParsedImport(parsed);
      if (!parsed.ok) {
        setError(parsed.headerError || "Could not parse uploaded file");
      } else {
        setBatchName(file.name.replace(/\.(xlsx|xls|csv|txt)$/i, ""));
      }
    } catch (e: any) {
      setError(e?.message || "Error reading file in browser");
    }
  };

  const handleConfirmImport = async () => {
    if (!parsedImport || !parsedImport.ok || parsedImport.validRows.length === 0) {
      setError("No valid Google Maps business listing URLs found to import.");
      return;
    }
    setImporting(true);
    setError("");
    setSuccess("");
    setImportProgress({ done: 0, total: parsedImport.validRows.length });

    try {
      // 1. Create batch header
      const createRes = await fetch("/api/admin/enrichment/batches", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          action: "create_batch",
          name: batchName.trim() || `Enrichment Batch (${parsedImport.validRows.length} URLs)`,
          original_filename: selectedFile?.name || "import.xlsx",
          file_format: parsedImport.fileFormat,
          speed_mode: speedMode,
          concurrency_limit: concurrencyLimit,
          delay_ms: delayMs,
          max_retries: maxRetries,
          total_uploaded_rows: parsedImport.totalUploadedRows,
        }),
      });
      const createData = await createRes.json();
      if (!createRes.ok || !createData.batch?.id) {
        throw new Error(createData.detail || "Failed to initialize enrichment batch");
      }
      const newBatchId = createData.batch.id;

      // 2. Stream valid rows in chunks of 1000 cleanly (stays well under Vercel 4.5MB limit)
      const CHUNK = 1000;
      const validRows = parsedImport.validRows;
      const errorRows = parsedImport.errorRows;
      const totalErrorChunks = Math.ceil(errorRows.length / CHUNK);
      const totalRowChunks = Math.ceil(validRows.length / CHUNK);
      const maxLoops = Math.max(totalRowChunks, totalErrorChunks, 1);

      for (let i = 0; i < maxLoops; i++) {
        const rSlice = validRows.slice(i * CHUNK, (i + 1) * CHUNK).map((r) => ({
          source_row_number: r.sourceRowNumber,
          source_sheet: r.sourceSheet,
          original_keyword: r.originalKeyword,
          business_name: r.businessName,
          source_meta: r.sourceMeta,
          google_maps_url: r.googleMapsUrl,
          website: r.website || "",
        }));
        const eSlice = errorRows.slice(i * CHUNK, (i + 1) * CHUNK).map((er) => ({
          source_sheet: er.sourceSheet,
          source_row_number: er.sourceRowNumber,
          raw_url: er.rawUrl,
          raw_business_name: er.rawBusinessName,
          original_keyword: er.originalKeyword,
          error_type: er.errorType,
          reason: er.reason,
        }));

        const chunkRes = await fetch("/api/admin/enrichment/batches", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${getToken()}`,
          },
          body: JSON.stringify({
            action: "append_rows",
            batch_id: newBatchId,
            rows: rSlice,
            errors: eSlice,
          }),
        });
        const chunkData = await chunkRes.json();
        if (!chunkRes.ok) {
          throw new Error(chunkData.detail || `Failed importing chunk #${i + 1}`);
        }
        setImportProgress({
          done: Math.min(validRows.length, (i + 1) * CHUNK),
          total: validRows.length,
        });
      }

      // 3. Finalize & recompute counts
      const finRes = await fetch("/api/admin/enrichment/batches", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          action: "finalize_import",
          batch_id: newBatchId,
          total_uploaded_rows: parsedImport.totalUploadedRows,
        }),
      });
      const finData = await finRes.json();
      if (!finRes.ok) throw new Error(finData.detail || "Failed finalizing import");

      setSuccess(
        `Imported ${finData.batch?.total_valid_urls?.toLocaleString() || validRows.length} valid unique Google Maps URLs into batch "${finData.batch?.name}".`
      );
      setParsedImport(null);
      setSelectedFile(null);
      setShowUploadPanel(false);
      setActiveFilter("all");
      setPage(1);
      await loadStudio({ batchId: newBatchId, filter: "all", search: "", jobStatus: "ALL", page: 1 }, true);
    } catch (e: any) {
      setError(e?.message || "Import failed");
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleBatchAction = async (
    action: "start" | "pause" | "resume" | "stop" | "retry_failed" | "restart_pending" | "update_config",
    targetBatchId?: string
  ) => {
    const bid = targetBatchId || activeBatch?.id;
    if (!bid) return;
    setError("");
    setSuccess("");
    const res = await fetch("/api/admin/enrichment/batches", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({
        action,
        batch_id: bid,
        speed_mode: speedMode,
        concurrency_limit: concurrencyLimit,
        delay_ms: delayMs,
        max_retries: maxRetries,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.detail || `Failed to execute ${action}`);
    } else {
      const labelMap: Record<string, string> = {
        start: "Batch started (RUNNING). Connected local Chrome worker can now claim & process URLs.",
        resume: "Batch resumed cleanly from last database checkpoint.",
        pause: "Batch paused safely. Completed records remain saved.",
        stop: "Batch stopped cleanly. Completed data preserved.",
        retry_failed: "Failed & verification-blocked items queued back to PENDING.",
        restart_pending: "Stalled processing locks reset cleanly to PENDING without touching completed rows.",
        update_config: "Concurrency, delay, and retry settings saved.",
      };
      setSuccess(labelMap[action] || `Action "${action}" succeeded.`);
      await loadStudio({ batchId: bid }, true);
    }
  };

  const applySpeedPreset = (mode: "SLOW" | "BALANCED" | "FAST") => {
    setSpeedMode(mode);
    if (mode === "SLOW") {
      setConcurrencyLimit(1);
      setDelayMs(2500);
    } else if (mode === "FAST") {
      setConcurrencyLimit(5);
      setDelayMs(900);
    } else {
      setConcurrencyLimit(3);
      setDelayMs(1500);
    }
  };

  const handleSaveWorkerDir = async () => {
    if (!workerDirInput.trim()) return;
    setSavingWorkerDir(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/enrichment/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ action: "save_worker_dir", local_worker_dir: workerDirInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Failed to save worker folder path");
      else {
        setLocalWorkerDir(data.local_worker_dir);
        setWorkerDirInput(data.local_worker_dir);
        setSuccess("Saved configurable Windows Local Worker path.");
      }
    } finally {
      setSavingWorkerDir(false);
    }
  };

  const handleBackupBatch = async (targetBatchId?: string) => {
    const bid = targetBatchId || activeBatch?.id;
    if (!bid) return;
    setBackingUp(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/enrichment/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ action: "backup_batch", batch_id: bid }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Backup failed");
      else {
        setSuccess(`Backup #${data.backup?.id} created (${Number(data.backed_items || 0).toLocaleString()} items safely archived).`);
        await loadStudio(undefined, true);
      }
    } finally {
      setBackingUp(false);
    }
  };

  const handleConfirmResetBatch = async () => {
    if (!resetTargetBatch?.id) return;
    if (resetConfirmText.trim() !== "RESET_BATCH") {
      setError('Type "RESET_BATCH" exactly to confirm backup & clean reset.');
      return;
    }
    setBackingUp(true);
    setError("");
    try {
      const res = await fetch("/api/admin/enrichment/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "backup_and_reset",
          batch_id: resetTargetBatch.id,
          confirm_phrase: "RESET_BATCH",
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Reset failed");
      else {
        setSuccess(
          `Saved DB Backup #${data.backup?.id} (${Number(data.backed_items || 0).toLocaleString()} rows) and safely reset "${resetTargetBatch.name}" to PENDING.`
        );
        setResetTargetBatch(null);
        setResetConfirmText("");
        await loadStudio({ batchId: resetTargetBatch.id, page: 1 }, false);
      }
    } finally {
      setBackingUp(false);
    }
  };

  const handleGenerateColdEmailsBatch = async (itemId?: number) => {
    if (!activeBatch?.id) return;
    setGeneratingEmails(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/enrichment/reverify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "generate_emails",
          batch_id: activeBatch.id,
          ...(itemId ? { item_id: itemId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Email draft generation failed");
      else {
        setSuccess(`Generated unique personalized cold email drafts for ${data.generated_count} business(es).`);
        if (itemId && data.updated_items?.[0]) {
          setDetailItem(data.updated_items[0]);
          setDetailSubject(data.updated_items[0].personalized_subject || "");
          setDetailBody(data.updated_items[0].personalized_body || "");
        }
        await loadStudio(undefined, true);
      }
    } finally {
      setGeneratingEmails(false);
    }
  };

  const handleSaveDetailEmail = async () => {
    if (!activeBatch?.id || !detailItem?.id) return;
    setSavingEmailDraft(true);
    try {
      const res = await fetch("/api/admin/enrichment/reverify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "save_email_draft",
          batch_id: activeBatch.id,
          item_id: detailItem.id,
          personalized_subject: detailSubject,
          personalized_body: detailBody,
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Failed saving email draft");
      else {
        setDetailItem(data.item);
        setSuccess("Saved edited personalized email draft for this business.");
        await loadStudio(undefined, true);
      }
    } finally {
      setSavingEmailDraft(false);
    }
  };

  const handleExportFilteredPdf = async (filterKey: EnrichmentFilterKey, targetBatch?: any) => {
    const batch = targetBatch || activeBatch;
    if (!batch?.id) return;
    const filterMeta = ENRICHMENT_FILTERS.find((f) => f.key === filterKey) || ENRICHMENT_FILTERS[0];
    const estCount = targetBatch ? Number(targetBatch.total_valid_urls || 0) : Number(filterCounts[filterKey] ?? 0);
    const PART_SIZE = 1200;
    const totalParts = Math.max(1, Math.ceil(Math.max(1, estCount) / PART_SIZE));

    setError("");
    setExportingLabel(`${filterMeta.label} PDF`);
    try {
      for (let part = 1; part <= totalParts; part++) {
        setExportProgress(
          totalParts > 1
            ? `Generating readable PDF part ${part} of ${totalParts}...`
            : `Generating readable PDF (${filterMeta.label})...`
        );
        const qs = new URLSearchParams({
          batch_id: batch.id,
          filter: filterKey,
          format: "pdf",
          part: String(part),
          part_size: String(PART_SIZE),
        });
        if (!targetBatch && appliedSearch) qs.set("search", appliedSearch);
        if (!targetBatch && jobStatusFilter !== "ALL") qs.set("job_status", jobStatusFilter);

        const res = await fetch(`/api/admin/enrichment/export?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.detail || "PDF export failed");
        }
        const blob = await res.blob();
        const partSuffix = totalParts > 1 ? `_part${part}of${totalParts}` : "";
        triggerDownload(blob, `business_enrichment_${filterMeta.filenameSlug}_${batch.id}${partSuffix}.pdf`);
      }
      setSuccess(`Downloaded readable PDF report${totalParts > 1 ? ` (${totalParts} parts)` : ""} cleanly.`);
    } catch (e: any) {
      setError(e?.message || "PDF export failed");
    } finally {
      setExportingLabel("");
      setExportProgress("");
    }
  };

  const handleRotateToken = async () => {
    setError("");
    setSuccess("");
    const res = await fetch("/api/admin/enrichment/batches", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({ action: "rotate_worker_token" }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.detail || "Failed to rotate worker token");
    else {
      if (data.worker_token) setWorkerToken(data.worker_token);
      if (data.worker_status) setWorkerStatus(data.worker_status);
      setSuccess("Previous worker token revoked! Copy the fresh Launch Command below.");
    }
  };

  const handleCloudWebsiteVerifyBatch = async (itemId?: number) => {
    if (!activeBatch?.id) return;
    setCloudWorking(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/enrichment/reverify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          batch_id: activeBatch.id,
          ...(itemId ? { item_id: itemId } : { limit: 5 }),
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Website verification failed");
      else {
        setSuccess(`Researched & DNS MX checked ${data.processed_count} official website(s).`);
        await loadStudio(undefined, true);
      }
    } catch (e: any) {
      setError(e?.message || "Website verification failed");
    } finally {
      setCloudWorking(false);
    }
  };

  const handleConfirmDeleteBatch = async () => {
    if (!deleteTargetBatch?.id) return;
    if (deleteConfirmText.trim() !== "DELETE") {
      setError('Type "DELETE" to confirm batch deletion.');
      return;
    }
    const res = await fetch("/api/admin/enrichment/batches", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({
        action: "delete_batch",
        batch_id: deleteTargetBatch.id,
        confirm_delete: "DELETE_BATCH",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.detail || "Delete failed");
    } else {
      setSuccess(`Deleted batch "${deleteTargetBatch.name}".`);
      const wasActive = activeBatch?.id === deleteTargetBatch.id;
      setDeleteTargetBatch(null);
      setDeleteConfirmText("");
      await loadStudio({ batchId: wasActive ? undefined : activeBatch?.id }, false);
    }
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  };

  const handleExportImportErrors = async (batchId: string, format: "xlsx" | "csv" = "xlsx") => {
    try {
      setExportingLabel("Import Error Report");
      const res = await fetch(
        `/api/admin/enrichment/export?type=import_errors&batch_id=${encodeURIComponent(batchId)}&format=${format}`,
        { headers: { Authorization: `Bearer ${getToken()}` } }
      );
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.detail || "Failed to download error report");
        return;
      }
      const blob = await res.blob();
      triggerDownload(blob, `enrichment_import_errors_${batchId}.${format}`);
    } finally {
      setExportingLabel("");
    }
  };

  /**
   * Reliable Filtered XLSX Export:
   * - For <= 3,500 records: streams directly from GET /api/admin/enrichment/export
   * - For large batches (up to 30,003+ records): streams in 2,000-row cursor pages cleanly via JSON API
   *   and builds a genuine compressed, frozen-header, hyperlinked XLSX without ever timing out on Vercel.
   */
  const handleExportFilteredXlsx = async (
    filterKey: EnrichmentFilterKey,
    targetBatch?: any
  ) => {
    const batch = targetBatch || activeBatch;
    if (!batch?.id) return;
    const filterMeta = ENRICHMENT_FILTERS.find((f) => f.key === filterKey) || ENRICHMENT_FILTERS[0];
    const estCount = targetBatch ? Number(targetBatch.total_valid_urls || 0) : Number(filterCounts[filterKey] ?? 0);

    setError("");
    setExportingLabel(filterMeta.exportLabel);
    setExportProgress(`Preparing ${filterMeta.label}...`);

    try {
      if (estCount <= 3500) {
        const qs = new URLSearchParams({
          batch_id: batch.id,
          filter: filterKey,
          format: "xlsx",
        });
        if (!targetBatch && appliedSearch) qs.set("search", appliedSearch);
        if (!targetBatch && jobStatusFilter !== "ALL") qs.set("job_status", jobStatusFilter);

        const res = await fetch(`/api/admin/enrichment/export?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.detail || "Export failed");
        }
        const blob = await res.blob();
        triggerDownload(blob, `business_enrichment_${filterMeta.filenameSlug}_${batch.id}.xlsx`);
        setSuccess(`Downloaded "${filterMeta.label}" XLSX cleanly.`);
      } else {
        // Keyset cursor pagination for huge 30,003+ exports
        const allRows: any[] = [];
        let cursor = 0;
        while (true) {
          const qs = new URLSearchParams({
            batch_id: batch.id,
            filter: filterKey,
            format: "json",
            cursor: String(cursor),
            limit: "2000",
          });
          if (!targetBatch && appliedSearch) qs.set("search", appliedSearch);
          if (!targetBatch && jobStatusFilter !== "ALL") qs.set("job_status", jobStatusFilter);

          const res = await fetch(`/api/admin/enrichment/export?${qs.toString()}`, {
            headers: { Authorization: `Bearer ${getToken()}` },
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.detail || "Export chunk fetch failed");
          const rows = data.rows || [];
          allRows.push(...rows);
          setExportProgress(`Fetched ${allRows.length.toLocaleString()} records...`);
          if (!data.next_cursor || rows.length === 0) break;
          cursor = Number(data.next_cursor);
        }

        setExportProgress(`Building XLSX workbook (${allRows.length.toLocaleString()} rows)...`);
        const bytes = buildEnrichmentXlsxUint8Array(allRows, {
          batchId: batch.id,
          batchName: batch.name,
          originalFilename: batch.original_filename,
          filterKey,
        });
        const blob = new Blob([bytes.buffer as ArrayBuffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        triggerDownload(blob, `business_enrichment_${filterMeta.filenameSlug}_${batch.id}.xlsx`);
        setSuccess(`Exported ${allRows.length.toLocaleString()} matching records (${filterMeta.label}) to XLSX.`);
      }
    } catch (e: any) {
      setError(e?.message || "Excel export failed");
    } finally {
      setExportingLabel("");
      setExportProgress("");
    }
  };

  if (initialLoading || authLoading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[60vh]">
        <div className="flex flex-col items-center gap-3 text-slate-400">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Verifying Master Owner Access — Business Contact Enrichment Studio...
          </span>
        </div>
      </div>
    );
  }

  const hasEnrichmentAccess = isTrueMasterOwner || Boolean((user as any)?.features?.business_contact_enrichment_studio);
  if (forbidden || !hasEnrichmentAccess) {
    return (
      <div className="p-8 max-w-xl mx-auto mt-16 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-center space-y-3">
        <Lock className="h-10 w-10 text-rose-400 mx-auto" />
        <h1 className="text-xl font-bold text-white">Restricted Master Owner Access</h1>
        <p className="text-sm text-slate-300">
          Business Contact Enrichment Studio is strictly restricted to the verified Master Owner account. Customer, Basic, Annual Pro, Legacy Lifetime, Preview, and standard Admin accounts do not have permission to view or run this module.
        </p>
      </div>
    );
  }

  const originUrl = typeof window !== "undefined" ? window.location.origin : "https://lead-scraper-mxs5.vercel.app";
  const setupCmd = `Set-Location "${localWorkerDir}"`;
  const connectCmd = `$env:USMAN_API_BASE="${originUrl}"; $env:USMAN_ENRICH_TOKEN="${workerToken}"; node enrichment-agent.js`;
  const workerBadge = computeWorkerBadge(activeBatch, workerStatus);
  const progressPct = activeBatch?.total_valid_urls > 0
    ? Math.min(100, Math.round((Number(activeBatch.total_processed || 0) / Number(activeBatch.total_valid_urls)) * 100))
    : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded border border-emerald-500/30">
            <Lock className="h-3 w-3" /> Master Owner Only · Research Tools
          </span>
          <h1 className="text-2xl font-extrabold text-white mt-1.5 flex items-center gap-2.5">
            <Building2 className="h-6 w-6 text-emerald-500 shrink-0" />
            <span>Business Contact Enrichment Studio</span>
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Import up to 30,003+ Google Maps business URLs, extract genuine listing details, research official websites + contact pages, verify email domains via DNS MX, normalize phone numbers with source attribution, filter by contact availability, and export clean XLSX files.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowUploadPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            {showUploadPanel ? "Hide Upload Panel" : "Upload New Excel / CSV"}
          </button>
          <button
            type="button"
            onClick={() => void loadStudio(activeBatch?.id, true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs font-semibold hover:bg-slate-800/60 cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        </div>
      </div>

      {/* Feedback Alerts */}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-500 dark:text-rose-300 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError("")} className="text-xs underline">Dismiss</button>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span className="flex-1">{success}</span>
          <button type="button" onClick={() => setSuccess("")} className="text-xs underline">Dismiss</button>
        </div>
      )}
      {exportProgress && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-700 dark:text-sky-300 flex items-center gap-2">
          <RefreshCw className="h-4 w-4 animate-spin shrink-0" />
          <span>{exportProgress}</span>
        </div>
      )}

      {/* Recoverable Batch Checkpoint Banner */}
      {recoverableBatch && recoverableBatch.id !== activeBatch?.id && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-blue-700 dark:text-blue-200">
            <strong>Unfinished enrichment batch detected:</strong> &ldquo;{recoverableBatch.name}&rdquo; ({Number(recoverableBatch.total_processed || 0).toLocaleString()} / {Number(recoverableBatch.total_valid_urls || 0).toLocaleString()} processed, {Number(recoverableBatch.total_pending || 0).toLocaleString()} pending).
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void loadStudio({ batchId: recoverableBatch.id, page: 1 }, false)}
              className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-xs font-semibold hover:bg-blue-500/20 cursor-pointer"
            >
              Open Batch
            </button>
            <button
              type="button"
              onClick={() => void handleBatchAction("resume", recoverableBatch.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Resume Saved Progress
            </button>
          </div>
        </div>
      )}

      {/* STEP 1 & 2 — EXCEL / CSV / TXT IMPORT */}
      {showUploadPanel && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
                STEP 1 &amp; 2 — Import Google Maps Listing URLs (.xlsx, .csv, .txt)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Upload multi-sheet workbooks directly from Google Maps Research Studio (30,003+ URLs supported via automatic column recognition, validation &amp; deduplication).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-400 mb-1.5">
                Select Excel / CSV / TXT File
              </label>
              <input
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                onChange={(e) => void handleFileChange(e.target.files?.[0] || null)}
                className="w-full text-xs file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-emerald-600 file:text-white hover:file:bg-emerald-500 border border-slate-700 rounded-xl p-1.5 bg-slate-950/50 cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1.5">
                Batch Name
              </label>
              <input
                type="text"
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
                placeholder="e.g. USA Agencies 30k Enrichment"
                className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950/60 text-xs text-white"
              />
            </div>
          </div>

          {parsedImport && parsedImport.ok && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Sheets Scanned</div>
                  <div className="text-lg font-bold text-white">{parsedImport.sheetsProcessed.toLocaleString()}</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Total Rows Found</div>
                  <div className="text-lg font-bold text-white">{parsedImport.totalUploadedRows.toLocaleString()}</div>
                </div>
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                  <div className="text-[10px] uppercase text-emerald-500">Valid Unique URLs</div>
                  <div className="text-lg font-bold text-emerald-400">{parsedImport.validRows.length.toLocaleString()}</div>
                </div>
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
                  <div className="text-[10px] uppercase text-amber-500">Duplicates Skipped</div>
                  <div className="text-lg font-bold text-amber-400">{parsedImport.duplicateCount.toLocaleString()}</div>
                </div>
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5">
                  <div className="text-[10px] uppercase text-rose-500">Invalid / Unsupported</div>
                  <div className="text-lg font-bold text-rose-400">{parsedImport.invalidCount.toLocaleString()}</div>
                </div>
              </div>

              {parsedImport.detectedColumnsSummary.length > 0 && (
                <div className="text-[11px] text-slate-400 space-y-0.5">
                  <div className="font-semibold text-slate-300">Auto-Detected Column Mapping Sample:</div>
                  {parsedImport.detectedColumnsSummary.slice(0, 4).map((line, idx) => (
                    <div key={idx} className="truncate font-mono text-[10px]">{line}</div>
                  ))}
                  {parsedImport.detectedColumnsSummary.length > 4 && (
                    <div className="text-[10px] italic">
                      ...and {parsedImport.sheetsProcessed - 4} more sheets mapped automatically.
                    </div>
                  )}
                </div>
              )}

              {importProgress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-emerald-400 font-semibold">
                    <span>Uploading &amp; saving validated URLs safely in chunks...</span>
                    <span>{importProgress.done.toLocaleString()} / {importProgress.total.toLocaleString()}</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleConfirmImport()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  <Upload className="h-4 w-4" />
                  {importing
                    ? "Saving Batch to Database..."
                    : `Import ${parsedImport.validRows.length.toLocaleString()} Valid Business URLs`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 3 — LOCAL CHROME + WEBSITE ENRICHMENT WORKER BRIDGE */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Chrome className="h-5 w-5 text-emerald-400" />
            <span className="font-bold text-sm text-white">Local Windows Chrome &amp; Website Worker Bridge</span>
            <span className={`text-xs px-2.5 py-0.5 rounded border font-semibold ${workerBadge.color}`}>
              {workerBadge.label}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleRotateToken()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 dark:text-rose-300 hover:bg-rose-500/10 text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Revoke &amp; Rotate Token
            </button>
            <button
              type="button"
              onClick={() => setShowLaunchCmd(!showLaunchCmd)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold cursor-pointer"
            >
              {showLaunchCmd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showLaunchCmd ? "Hide Command" : "Show PowerShell Command"}
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(setupCmd);
                setSuccess(`Copied PowerShell Setup Command: ${setupCmd}`);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
            >
              <Terminal className="h-3.5 w-3.5" /> Copy PowerShell Setup Command
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(connectCmd);
                setSuccess("Enrichment Worker launch command copied! Paste directly after running the Setup Command.");
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" /> Copy Launch Command
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-400">
          Step 1: Paste <strong>Copy PowerShell Setup Command</strong> in PowerShell to open your local folder. Step 2: Paste <strong>Copy Launch Command</strong> to start <code className="px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300">node enrichment-agent.js</code>. Progress checkpoints after every single business.
        </p>

        <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
          <FolderOpen className="h-4 w-4 text-slate-400 shrink-0" />
          <span className="text-slate-400">Local Worker Folder:</span>
          <input
            type="text"
            value={workerDirInput}
            onChange={(e) => setWorkerDirInput(e.target.value)}
            className="flex-1 min-w-[260px] px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 font-mono text-[11px] text-white"
          />
          <button
            type="button"
            disabled={savingWorkerDir || workerDirInput.trim() === localWorkerDir}
            onClick={() => void handleSaveWorkerDir()}
            className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-40 text-[11px] font-semibold cursor-pointer"
          >
            {savingWorkerDir ? "Saving..." : "Save Path"}
          </button>
        </div>

        {showLaunchCmd && (
          <div className="space-y-2">
            <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-sky-300 overflow-x-auto select-all font-mono">
              # 1. Setup Folder Command{"\n"}{setupCmd}{"\n\n"}# 2. Launch Command{"\n"}{connectCmd}
            </pre>
          </div>
        )}

        {activeBatch?.status === "RUNNING" && workerBadge.label === "Worker Not Connected" && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>
              <strong>Queue is RUNNING, waiting for Local Worker:</strong> No worker heartbeat detected in the last 25 seconds. Copy and run the PowerShell Launch Command inside <code className="font-mono">local-maps-agent</code> to process Google Maps URLs — nothing executes silently when the worker is offline.
            </span>
          </div>
        )}
      </div>

      {/* ACTIVE BATCH WORKSPACE */}
      {activeBatch ? (
        <div className="space-y-6">
          {/* STEP 3 & 4 — ACTIVE BATCH CONTROLS & LIVE DASHBOARD COUNTS */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-white">{activeBatch.name}</h2>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-blue-500/15 text-blue-600 dark:text-blue-300 border border-blue-500/30">
                    {activeBatch.status}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Source file: <span className="font-semibold text-slate-300">{activeBatch.original_filename}</span> · Batch ID: <span className="font-mono">{activeBatch.id}</span>
                </p>
              </div>

              {/* Control Buttons */}
              <div className="flex flex-wrap gap-2">
                {activeBatch.status === "RUNNING" ? (
                  <button
                    type="button"
                    onClick={() => void handleBatchAction("pause")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                ) : activeBatch.status === "PAUSED" || activeBatch.status === "STOPPED" ? (
                  <button
                    type="button"
                    onClick={() => void handleBatchAction("resume")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" /> Resume
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleBatchAction("start")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" /> Start Research
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleBatchAction("stop")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5" /> Stop
                </button>
                <button
                  type="button"
                  onClick={() => void handleBatchAction("retry_failed")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-500/40 text-amber-600 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/10 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retry Failed
                </button>
                <button
                  type="button"
                  onClick={() => void handleBatchAction("restart_pending")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                  title="Recover any stalled PROCESSING rows back to PENDING without touching completed records"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Restart Pending
                </button>
                {Number(activeBatch.with_website || 0) > 0 && (
                  <button
                    type="button"
                    disabled={cloudWorking}
                    onClick={() => void handleCloudWebsiteVerifyBatch()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-sky-500/40 text-sky-600 dark:text-sky-300 text-xs font-semibold hover:bg-sky-500/10 disabled:opacity-50 cursor-pointer"
                    title="Re-crawl next 5 websites with pending website stage & verify DNS MX"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" /> {cloudWorking ? "Verifying..." : "Verify Next 5 Websites"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={generatingEmails}
                  onClick={() => void handleGenerateColdEmailsBatch()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-purple-500/40 text-purple-300 text-xs font-semibold hover:bg-purple-500/10 disabled:opacity-50 cursor-pointer"
                  title="Generate business-specific cold email subjects & bodies (with 48h free trial) for completed records missing email copy"
                >
                  <Sparkles className="h-3.5 w-3.5" /> {generatingEmails ? "Generating..." : "Generate Cold Emails (150)"}
                </button>
              </div>
            </div>

            {/* Live Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap justify-between text-xs">
                <span className="text-slate-300 font-semibold">
                  Progress: {Number(activeBatch.total_processed || 0).toLocaleString()} / {Number(activeBatch.total_valid_urls || 0).toLocaleString()} ({progressPct}%)
                </span>
                {activeBatch.current_business_name && (
                  <span className="text-slate-400 truncate max-w-md">
                    Last Saved: <strong className="text-emerald-400">{activeBatch.current_business_name}</strong>
                  </span>
                )}
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-sky-500 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Required Dashboard Metric Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              {[
                { label: "Total Imported", val: activeBatch.total_valid_urls, tone: "text-white" },
                { label: "Processed", val: activeBatch.total_processed, tone: "text-sky-400" },
                { label: "Succeeded", val: activeBatch.total_succeeded, tone: "text-emerald-400" },
                { label: "Pending", val: activeBatch.total_pending, tone: "text-amber-400" },
                { label: "Failed / Blocked", val: activeBatch.total_failed, tone: "text-rose-400" },
                { label: "Duplicates / Invalid", val: Number(activeBatch.total_duplicate_urls || 0) + Number(activeBatch.total_invalid_urls || 0), tone: "text-slate-400" },
                { label: "With Email", val: activeBatch.with_email, tone: "text-emerald-400" },
                { label: "With Phone", val: activeBatch.with_phone, tone: "text-sky-400" },
                { label: "With Website", val: activeBatch.with_website, tone: "text-indigo-400" },
                { label: "Email + Phone", val: activeBatch.with_email_and_phone, tone: "text-teal-400" },
                { label: "All Three (E+P+W)", val: activeBatch.with_all_three, tone: "text-emerald-300" },
                { label: "No Contact Info", val: filterCounts.no_contact ?? 0, tone: "text-slate-400" },
              ].map((card) => (
                <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{card.label}</div>
                  <div className={`text-xl font-extrabold mt-0.5 ${card.tone}`}>
                    {Number(card.val || 0).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>

            {/* 3-Mode Worker Pacing Settings + Backup/Reset + Import Error Report */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <SlidersHorizontal className="h-4 w-4 text-slate-400" />
                <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
                  {(
                    [
                      { key: "SLOW", label: "Slow (1)" },
                      { key: "BALANCED", label: "Balanced (3)" },
                      { key: "FAST", label: "Fast (5)" },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => applySpeedPreset(preset.key)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                        speedMode === preset.key
                          ? "bg-emerald-600 text-white"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  Live Effective: <strong className="text-sky-300">{activeBatch.effective_concurrency ?? concurrencyLimit}</strong>
                  {Number(activeBatch.auto_throttle_events || 0) > 0
                    ? ` (${activeBatch.auto_throttle_events} backoff events)`
                    : ""}
                </span>
                <label className="flex items-center gap-1.5 text-slate-400">
                  <span>Delay (ms):</span>
                  <input
                    type="number"
                    min={500}
                    max={10000}
                    step={250}
                    value={delayMs}
                    onChange={(e) => setDelayMs(Number(e.target.value))}
                    className="w-20 px-2 py-1 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-slate-400">
                  <span>Retries:</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    value={maxRetries}
                    onChange={(e) => setMaxRetries(Number(e.target.value))}
                    className="w-14 px-2 py-1 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void handleBatchAction("update_config")}
                  className="px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Save Speed &amp; Pacing
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={backingUp}
                  onClick={() => void handleBackupBatch(activeBatch.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 text-sky-300 text-xs font-semibold hover:bg-sky-500/10 cursor-pointer"
                >
                  <Archive className="h-3.5 w-3.5" /> {backingUp ? "Backing up..." : "Create Safe Backup"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResetTargetBatch(activeBatch);
                    setResetConfirmText("");
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-300 text-xs font-semibold hover:bg-amber-500/10 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Backup &amp; Reset Results
                </button>
                {(Number(activeBatch.total_duplicate_urls || 0) + Number(activeBatch.total_invalid_urls || 0) > 0 ||
                  importErrorsPreview.length > 0) && (
                  <button
                    type="button"
                    onClick={() => void handleExportImportErrors(activeBatch.id, "xlsx")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-600 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/10 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" /> Download Import Error Report (.xlsx)
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* STEP 6 & 7 — SMART 9 CONTACT FILTERS + DEDICATED XLSX EXPORTS */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">STEP 6 &amp; 7 — Smart Contact Filters &amp; Dedicated Excel Exports</h3>
                <p className="text-xs text-slate-400">
                  Switch filters without modifying stored records. Export any exact contact slice cleanly to XLSX.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={Boolean(exportingLabel)}
                  onClick={() => void handleExportFilteredXlsx(activeFilter)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  {exportingLabel
                    ? exportingLabel + "..."
                    : `${(ENRICHMENT_FILTERS.find((f) => f.key === activeFilter) || ENRICHMENT_FILTERS[0]).exportLabel} (${Number(filterCounts[activeFilter] ?? 0).toLocaleString()}).xlsx`}
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingLabel)}
                  onClick={() => void handleExportFilteredPdf(activeFilter)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  <FileText className="h-4 w-4" />
                  Export PDF
                </button>
              </div>
            </div>

            {/* 9 Required Filter Pills */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {ENRICHMENT_FILTERS.map((f) => {
                const isSel = activeFilter === f.key;
                const cnt = Number(filterCounts[f.key] ?? 0);
                return (
                  <div
                    key={f.key}
                    className={`rounded-xl border p-2.5 transition-all flex flex-col justify-between gap-1.5 ${
                      isSel
                        ? "border-emerald-500 bg-emerald-500/15"
                        : "border-slate-800 bg-slate-950/40 hover:border-slate-700"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFilter(f.key);
                        setPage(1);
                        void loadStudio({ filter: f.key, page: 1 }, true);
                      }}
                      className="text-left w-full cursor-pointer"
                      title={f.description}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className={`text-xs font-bold ${isSel ? "text-emerald-400" : "text-white"}`}>
                          {f.label}
                        </span>
                        <span className="text-xs font-extrabold text-slate-300">
                          {cnt.toLocaleString()}
                        </span>
                      </div>
                    </button>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={Boolean(exportingLabel)}
                        onClick={() => void handleExportFilteredXlsx(f.key)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-slate-800/80 hover:bg-amber-500 hover:text-slate-950 text-[10px] font-bold text-slate-300 transition-colors cursor-pointer"
                      >
                        <Download className="h-3 w-3" /> XLSX
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(exportingLabel)}
                        onClick={() => void handleExportFilteredPdf(f.key)}
                        className="inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-slate-800/80 hover:bg-rose-600 hover:text-white text-[10px] font-bold text-slate-300 transition-colors cursor-pointer"
                      >
                        <FileText className="h-3 w-3" /> PDF
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Server-Side Search & Status Filter */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedSearch(searchInput.trim());
                setPage(1);
                void loadStudio({ search: searchInput.trim(), page: 1 }, true);
              }}
              className="flex flex-wrap gap-2 items-center"
            >
              <div className="relative flex-1 min-w-[220px]">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search by business name, email, phone, city, domain, or keyword..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-700 bg-slate-950/60 text-xs text-white"
                />
              </div>
              <select
                value={jobStatusFilter}
                onChange={(e) => {
                  setJobStatusFilter(e.target.value);
                  setPage(1);
                  void loadStudio({ jobStatus: e.target.value, page: 1 }, true);
                }}
                className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-950/60 text-xs text-white"
              >
                <option value="ALL">All Queue States</option>
                <option value="COMPLETED">Completed</option>
                <option value="PENDING">Pending</option>
                <option value="PROCESSING">Processing</option>
                <option value="FAILED">Failed</option>
                <option value="BLOCKED_CAPTCHA">CAPTCHA Blocked</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
              >
                Apply Search
              </button>
              {appliedSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setAppliedSearch("");
                    setPage(1);
                    void loadStudio({ search: "", page: 1 }, true);
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-700 text-xs cursor-pointer"
                >
                  Clear
                </button>
              )}
            </form>
          </div>

          {/* STEP 5 — PAGINATED EXTRACTED BUSINESS RESULTS TABLE */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-white">
                Showing Page {pagination.page} of {pagination.total_pages} ({pagination.total_matching.toLocaleString()} matching records)
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-400">Rows/page:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    const nextSize = Number(e.target.value);
                    setPageSize(nextSize);
                    setPage(1);
                    void loadStudio({ pageSize: nextSize, page: 1 }, true);
                  }}
                  className="px-2 py-1 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={200}>200</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                    <th className="py-3 px-3">Business Name</th>
                    <th className="py-3 px-3">Email</th>
                    <th className="py-3 px-3">Phone</th>
                    <th className="py-3 px-3">Website</th>
                    <th className="py-3 px-3">Address</th>
                    <th className="py-3 px-3">Google Maps URL</th>
                    <th className="py-3 px-3">Reviews &amp; Email</th>
                    <th className="py-3 px-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        No records match this filter / search criteria yet.
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <tr key={item.id} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-3 font-semibold text-white max-w-[230px]">
                          <div className="flex items-center gap-2">
                            {item.photo_url && (
                              <img
                                src={item.photo_url}
                                alt={item.business_name || "Listing photo"}
                                className="h-8 w-8 rounded-md object-cover border border-slate-700 shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="truncate">{item.business_name || item.source_business_name || "(Pending Name)"}</div>
                              <div className="text-[10px] text-slate-400 truncate flex items-center gap-1.5">
                                <span className="truncate">{item.business_category || item.original_keyword || item.extraction_status}</span>
                                {item.rating != null && (
                                  <span className="text-amber-300 font-semibold shrink-0">
                                    ★ {item.rating}{item.review_count != null ? ` (${item.review_count})` : ""}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 max-w-[210px]">
                          {item.email ? (
                            <div>
                              <div className="font-mono text-[11px] text-emerald-400 truncate">{item.email}</div>
                              {item.email_source_url && (
                                <a
                                  href={item.email_source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[10px] text-slate-400 hover:underline truncate block"
                                >
                                  Source: {item.email_source_url}
                                </a>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[160px]">
                          {item.phone ? (
                            <div>
                              <div className="font-mono text-[11px] text-slate-200">{item.normalized_phone || item.phone}</div>
                              {item.normalized_phone && item.normalized_phone !== item.phone && (
                                <div className="text-[10px] text-slate-400">{item.phone}</div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[180px]">
                          {item.website ? (
                            <a
                              href={item.website}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sky-400 hover:underline truncate max-w-[165px]"
                            >
                              <span className="truncate">{item.website_domain || item.website}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[200px]">
                          <div className="truncate text-slate-300">{item.address || "—"}</div>
                          {(item.city || item.country) && (
                            <div className="text-[10px] text-slate-400 truncate">
                              {[item.city, item.state_region, item.country].filter(Boolean).join(", ")}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[160px]">
                          <a
                            href={item.google_maps_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-400 hover:underline"
                          >
                            <span>Open Maps</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <EmailBadge status={item.email_verification_status} />
                          <div className="text-[10px] text-slate-400 mt-0.5">{item.extraction_status}</div>
                          <div className="flex items-center gap-1 mt-1">
                            {Number(item.review_negative_count || 0) > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[9px] font-bold">
                                {item.review_negative_count} neg rev ({item.review_confidence})
                              </span>
                            )}
                            {item.has_personalized_email && (
                              <span className="px-1.5 py-0.2 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 text-[9px] font-bold">
                                Draft Ready
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setDetailItem(item);
                              setDetailSubject(item.personalized_subject || "");
                              setDetailBody(item.personalized_body || "");
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 text-[11px] font-semibold cursor-pointer"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="p-3 border-t border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-400">
                Page {pagination.page} of {pagination.total_pages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => {
                    const nextPage = Math.max(1, pagination.page - 1);
                    setPage(nextPage);
                    void loadStudio({ page: nextPage }, true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.total_pages}
                  onClick={() => {
                    const nextPage = Math.min(pagination.total_pages, pagination.page + 1);
                    setPage(nextPage);
                    void loadStudio({ page: nextPage }, true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400">
          Upload an Excel/CSV/TXT file of Google Maps business listing URLs above to create your first Enrichment Batch.
        </div>
      )}

      {/* PROCESSING HISTORY, MAPS PRESERVATION STATUS & SAFE BACKUPS */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <History className="h-4 w-4 text-emerald-400" />
            <span>Processing History &amp; Safe Batch Management</span>
          </div>
          <div className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-lg">
            Preserved Maps Studio Data: {mapsStudioSummary.sessions_count} sessions · {mapsStudioSummary.keywords_count.toLocaleString()} keywords · {mapsStudioSummary.urls_count.toLocaleString()} URLs
          </div>
        </div>
        {backups.length > 0 && (
          <div className="text-[11px] text-slate-400 flex flex-wrap gap-2 items-center">
            <Archive className="h-3.5 w-3.5 text-sky-400" />
            <span>Verified Batch Backups in DB ({backups.length}):</span>
            {backups.slice(0, 4).map((bk) => (
              <span key={bk.id} className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[10px]">
                #{bk.id} ({bk.backup_type} · {Number(bk.items_count || 0).toLocaleString()} items)
              </span>
            ))}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] uppercase text-slate-400">
                <th className="py-2 px-2.5">Import Date</th>
                <th className="py-2 px-2.5">Batch / Filename</th>
                <th className="py-2 px-2.5">Status</th>
                <th className="py-2 px-2.5">Imported</th>
                <th className="py-2 px-2.5">Completed</th>
                <th className="py-2 px-2.5">Failed</th>
                <th className="py-2 px-2.5">Email</th>
                <th className="py-2 px-2.5">Phone</th>
                <th className="py-2 px-2.5">Website</th>
                <th className="py-2 px-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-6 text-center text-slate-400">
                    No enrichment batches created yet.
                  </td>
                </tr>
              ) : (
                batches.map((b) => (
                  <tr
                    key={b.id}
                    className={`hover:bg-white/[0.02] ${activeBatch?.id === b.id ? "bg-emerald-500/5" : ""}`}
                  >
                    <td className="py-2 px-2.5 text-slate-400 whitespace-nowrap">
                      {new Date(b.created_at).toLocaleString()}
                    </td>
                    <td className="py-2 px-2.5 max-w-[220px]">
                      <div className="font-semibold text-white truncate">{b.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">{b.original_filename}</div>
                    </td>
                    <td className="py-2 px-2.5">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300">
                        {b.status}
                      </span>
                    </td>
                    <td className="py-2 px-2.5">{Number(b.total_valid_urls || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5 text-emerald-400 font-semibold">{Number(b.total_succeeded || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5 text-rose-400">{Number(b.total_failed || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5">{Number(b.with_email || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5">{Number(b.with_phone || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5">{Number(b.with_website || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setPage(1);
                          void loadStudio({ batchId: b.id, page: 1 }, false);
                        }}
                        className="px-2 py-1 rounded border border-slate-700 hover:bg-slate-800 text-[10px] font-semibold cursor-pointer"
                      >
                        Open
                      </button>
                      {(b.status === "PAUSED" || b.status === "STOPPED" || b.status === "READY") && Number(b.total_pending || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleBatchAction("resume", b.id)}
                          className="px-2 py-1 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[10px] font-semibold cursor-pointer"
                        >
                          Resume
                        </button>
                      )}
                      {Number(b.total_failed || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleBatchAction("retry_failed", b.id)}
                          className="px-2 py-1 rounded border border-amber-500/40 text-amber-400 text-[10px] font-semibold cursor-pointer"
                        >
                          Retry Failed
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleExportFilteredXlsx("all", b)}
                        className="px-2 py-1 rounded border border-amber-500/40 text-amber-400 text-[10px] font-semibold cursor-pointer"
                      >
                        Export
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTargetBatch(b);
                          setDeleteConfirmText("");
                        }}
                        className="px-2 py-1 rounded border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 text-[10px] font-semibold cursor-pointer"
                        title="Delete batch"
                      >
                        <Trash2 className="h-3 w-3 inline" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* BUSINESS DETAIL & TRACEABLE SOURCE MODAL */}
      {detailItem && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  {detailItem.business_name || detailItem.source_business_name || "Business Record"}
                </h3>
                <p className="text-xs text-slate-400">
                  Keyword: {detailItem.original_keyword || "—"} · Row #{detailItem.source_row_number} ({detailItem.source_sheet})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-800 p-3 space-y-1">
                <div className="text-[10px] uppercase text-slate-400">Primary Email &amp; Verification</div>
                <div className="font-mono text-emerald-400 break-all">{detailItem.email || "Missing"}</div>
                <div><EmailBadge status={detailItem.email_verification_status} /></div>
                <div className="text-[11px] text-slate-400">
                  Syntax: {detailItem.email_syntax_valid ? "Valid" : "—"} · MX Checked: {detailItem.email_mx_checked ? (detailItem.email_mx_valid ? "MX Found" : "No MX") : "Pending"}
                </div>
                {detailItem.email_source_url && (
                  <a href={detailItem.email_source_url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-sky-400 hover:underline break-all block">
                    Email Source: {detailItem.email_source_url}
                  </a>
                )}
              </div>

              <div className="rounded-xl border border-slate-800 p-3 space-y-1">
                <div className="text-[10px] uppercase text-slate-400">Phone &amp; Normalization</div>
                <div className="font-mono text-white">{detailItem.normalized_phone || detailItem.phone || "Missing"}</div>
                {detailItem.phone && detailItem.normalized_phone && detailItem.phone !== detailItem.normalized_phone && (
                  <div className="text-[11px] text-slate-400">Displayed: {detailItem.phone}</div>
                )}
                <div className="text-[11px] text-slate-400">Status: {detailItem.phone_status || "Missing"}</div>
                {detailItem.phone_source_url && (
                  <a href={detailItem.phone_source_url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-sky-400 hover:underline break-all block">
                    Phone Source: {detailItem.phone_source_url}
                  </a>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 p-3 text-xs space-y-1.5">
              <div><strong className="text-slate-300">Website:</strong> {detailItem.website ? <a href={detailItem.website} target="_blank" rel="noopener noreferrer" className="text-sky-400 hover:underline break-all">{detailItem.website}</a> : "Not Found"}</div>
              <div><strong className="text-slate-300">Contact Page:</strong> {detailItem.contact_page_url ? <a href={detailItem.contact_page_url} target="_blank" rel="noopener noreferrer" className="text-sky-400 hover:underline break-all">{detailItem.contact_page_url}</a> : "—"}</div>
              <div><strong className="text-slate-300">Address:</strong> {[detailItem.address, detailItem.city, detailItem.state_region, detailItem.country].filter(Boolean).join(" | ") || "—"}</div>
              <div><strong className="text-slate-300">Category:</strong> {detailItem.business_category || "—"}</div>
              <div><strong className="text-slate-300">Google Maps URL:</strong> <a href={detailItem.google_maps_url} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline break-all">{detailItem.google_maps_url}</a></div>
              {detailItem.last_error && (
                <div className="text-rose-400"><strong>Note / Error:</strong> {detailItem.last_error}</div>
              )}
            </div>

            {Array.isArray(detailItem.additional_emails) && detailItem.additional_emails.length > 0 && (
              <div className="rounded-xl border border-slate-800 p-3 text-xs space-y-1">
                <div className="font-semibold text-slate-300">Additional Discovered Business Emails</div>
                {detailItem.additional_emails.map((ae: any, idx: number) => (
                  <div key={idx} className="flex flex-wrap justify-between gap-2 text-[11px]">
                    <span className="font-mono text-emerald-400">{ae.email}</span>
                    <span className="text-slate-400">{ae.status} · {ae.source_url || ae.sourceUrl}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Phase 5: Negative Review Intelligence */}
            <div className="rounded-xl border border-amber-500/25 bg-amber-950/15 p-3.5 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-200 flex items-center gap-1.5">
                  <MessageSquareWarning className="h-4 w-4 text-amber-400" />
                  Google Maps Negative Review Intelligence
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono text-[10px]">
                  Status: {detailItem.review_status || "Unavailable"} · Confidence: {detailItem.review_confidence || "Unavailable"}
                </span>
              </div>
              <p className="text-slate-300">{detailItem.review_summary || "Reviews not yet analyzed for this business."}</p>
              {Array.isArray(detailItem.review_problems) && detailItem.review_problems.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detailItem.review_problems.map((p: string, idx: number) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200 text-[10px]">
                      {p}
                    </span>
                  ))}
                </div>
              )}
              {detailItem.opportunity_analysis && (
                <div className="text-[11px] text-slate-300 bg-black/30 rounded-lg p-2.5 border border-white/10">
                  <strong className="text-emerald-300 block mb-0.5">USMAN AI GTM Opportunity Fit:</strong>
                  {detailItem.opportunity_analysis}
                </div>
              )}
              {Array.isArray(detailItem.review_evidence) && detailItem.review_evidence.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase text-slate-400">Sanitized Excerpts (No Reviewer PII):</div>
                  {detailItem.review_evidence.map((ev: any, idx: number) => (
                    <div key={idx} className="text-[11px] text-slate-400 bg-slate-950/70 px-2.5 py-1.5 rounded border border-slate-800">
                      [{ev.rating ? `${ev.rating}★` : "Low"}{ev.date_text ? ` · ${ev.date_text}` : ""}] &ldquo;{ev.excerpt}&rdquo;
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Phase 6: Personalized Cold Email Draft Editor */}
            <div className="rounded-xl border border-purple-500/30 bg-purple-950/15 p-3.5 text-xs space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-purple-200 flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-purple-400" />
                  Personalized Cold Email Draft (48-Hour Trial)
                </span>
                <button
                  type="button"
                  disabled={generatingEmails}
                  onClick={() => void handleGenerateColdEmailsBatch(detailItem.id)}
                  className="px-2.5 py-1 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 text-purple-200 border border-purple-500/40 text-[10px] font-bold cursor-pointer"
                >
                  {generatingEmails ? "Generating..." : "Auto-Generate Draft"}
                </button>
              </div>
              <input
                type="text"
                value={detailSubject}
                onChange={(e) => setDetailSubject(e.target.value)}
                placeholder="Personalized subject line..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white text-xs"
              />
              <textarea
                rows={6}
                value={detailBody}
                onChange={(e) => setDetailBody(e.target.value)}
                placeholder="Personalized business-specific email body..."
                className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 text-slate-200 text-xs font-sans"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingEmailDraft}
                  onClick={() => void handleSaveDetailEmail()}
                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold cursor-pointer"
                >
                  {savingEmailDraft ? "Saving..." : "Save Cold Email Draft"}
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              {detailItem.website && (
                <button
                  type="button"
                  disabled={cloudWorking}
                  onClick={() => void handleCloudWebsiteVerifyBatch(detailItem.id)}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Re-Crawl Website &amp; MX Check
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXPLICIT BACKUP & RESET BATCH MODAL */}
      {resetTargetBatch && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-slate-900 p-5 space-y-4">
            <h3 className="text-base font-bold text-amber-300 flex items-center gap-2">
              <Archive className="h-4 w-4" /> Backup &amp; Reset Enrichment Results
            </h3>
            <p className="text-xs text-slate-300">
              This will FIRST snapshot all <strong>{Number(resetTargetBatch.total_valid_urls || 0).toLocaleString()}</strong> records (including all <strong>{Number(resetTargetBatch.total_succeeded || 0).toLocaleString()}</strong> completed results) into a database backup, then clear extracted contacts/emails/reviews so all URLs return cleanly to <code className="text-white">PENDING</code>. Existing Google Maps Research Studio data is untouched.
            </p>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Type <span className="font-mono font-bold text-white">RESET_BATCH</span> to confirm backup &amp; reset:
              </label>
              <input
                type="text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder="RESET_BATCH"
                className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white font-mono"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTargetBatch(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetConfirmText.trim() !== "RESET_BATCH" || backingUp}
                onClick={() => void handleConfirmResetBatch()}
                className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-bold cursor-pointer"
              >
                {backingUp ? "Backing Up & Resetting..." : "Create Backup & Reset Batch"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXPLICIT DELETE CONFIRMATION MODAL */}
      {deleteTargetBatch && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-slate-900 p-5 space-y-4">
            <h3 className="text-base font-bold text-rose-400 flex items-center gap-2">
              <Trash2 className="h-4 w-4" /> Confirm Batch Deletion
            </h3>
            <p className="text-xs text-slate-300">
              You are about to permanently delete enrichment batch <strong>&ldquo;{deleteTargetBatch.name}&rdquo;</strong> ({Number(deleteTargetBatch.total_valid_urls || 0).toLocaleString()} records). Existing Google Maps Research Studio data and client leads will NOT be touched.
            </p>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Type <span className="font-mono font-bold text-white">DELETE</span> to confirm:
              </label>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
              />
            </div>
            {/* Phase 5: Negative Review Intelligence */}
            <div className="rounded-xl border border-amber-500/25 bg-amber-950/15 p-3.5 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-200 flex items-center gap-1.5">
                  <MessageSquareWarning className="h-4 w-4 text-amber-400" />
                  Google Maps Negative Review Intelligence
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono text-[10px]">
                  Status: {detailItem.review_status || "Unavailable"} · Confidence: {detailItem.review_confidence || "Unavailable"}
                </span>
              </div>
              <p className="text-slate-300">{detailItem.review_summary || "Reviews not yet analyzed for this business."}</p>
              {Array.isArray(detailItem.review_problems) && detailItem.review_problems.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detailItem.review_problems.map((p: string, idx: number) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200 text-[10px]">
                      {p}
                    </span>
                  ))}
                </div>
              )}
              {detailItem.opportunity_analysis && (
                <div className="text-[11px] text-slate-300 bg-black/30 rounded-lg p-2.5 border border-white/10">
                  <strong className="text-emerald-300 block mb-0.5">USMAN AI GTM Opportunity Fit:</strong>
                  {detailItem.opportunity_analysis}
                </div>
              )}
              {Array.isArray(detailItem.review_evidence) && detailItem.review_evidence.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase text-slate-400">Sanitized Excerpts (No Reviewer PII):</div>
                  {detailItem.review_evidence.map((ev: any, idx: number) => (
                    <div key={idx} className="text-[11px] text-slate-400 bg-slate-950/70 px-2.5 py-1.5 rounded border border-slate-800">
                      [{ev.rating ? `${ev.rating}★` : "Low"}{ev.date_text ? ` · ${ev.date_text}` : ""}] &ldquo;{ev.excerpt}&rdquo;
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Phase 6: Personalized Cold Email Draft Editor */}
            <div className="rounded-xl border border-purple-500/30 bg-purple-950/15 p-3.5 text-xs space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-purple-200 flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-purple-400" />
                  Personalized Cold Email Draft (48-Hour Trial)
                </span>
                <button
                  type="button"
                  disabled={generatingEmails}
                  onClick={() => void handleGenerateColdEmailsBatch(detailItem.id)}
                  className="px-2.5 py-1 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 text-purple-200 border border-purple-500/40 text-[10px] font-bold cursor-pointer"
                >
                  {generatingEmails ? "Generating..." : "Auto-Generate Draft"}
                </button>
              </div>
              <input
                type="text"
                value={detailSubject}
                onChange={(e) => setDetailSubject(e.target.value)}
                placeholder="Personalized subject line..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white text-xs"
              />
              <textarea
                rows={6}
                value={detailBody}
                onChange={(e) => setDetailBody(e.target.value)}
                placeholder="Personalized business-specific email body..."
                className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 text-slate-200 text-xs font-sans"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingEmailDraft}
                  onClick={() => void handleSaveDetailEmail()}
                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold cursor-pointer"
                >
                  {savingEmailDraft ? "Saving..." : "Save Cold Email Draft"}
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTargetBatch(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteConfirmText.trim() !== "DELETE"}
                onClick={() => void handleConfirmDeleteBatch()}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
              >
                Permanently Delete Batch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
