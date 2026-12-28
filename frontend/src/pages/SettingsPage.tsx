import { Check, Download, Music2, RefreshCw, Save, Send, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PreviewCurationPanel } from "../components/PreviewCurationPanel";
import { api } from "../lib/api";
import type { ShowcaseStatusResponse } from "../showcaseTypes";
import type {
  AppSettings,
  JobType,
  PreviewStatusResponse,
  PriceRefreshMode,
  SyncRunRecord,
  SyncStatus,
  TelegramNotificationStatus,
  TelegramTestResponse,
  TriageStatusResponse,
} from "../types";

interface SettingsPageProps {
  syncStatus: SyncStatus | null;
  runs: SyncRunRecord[];
  onTriggerSync: (jobType: JobType) => void;
  onRefreshWantlistBaseline: () => void;
  onSettingsSaved: (next: AppSettings) => void;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function SettingsPage({
  syncStatus,
  runs,
  onTriggerSync,
  onRefreshWantlistBaseline,
  onSettingsSaved,
}: SettingsPageProps) {
  const [form, setForm] = useState<AppSettings | null>(() =>
    syncStatus?.settings
      ? {
          ...syncStatus.settings,
          wantlist_restock_only_alerts:
            syncStatus.settings.wantlist_restock_only_alerts ?? true,
          wantlist_grail_tracked_low_alerts:
            syncStatus.settings.wantlist_grail_tracked_low_alerts ?? true,
          telegram_enabled: syncStatus.settings.telegram_enabled ?? true,
          telegram_chat_id: syncStatus.settings.telegram_chat_id ?? "",
          telegram_thread_id: syncStatus.settings.telegram_thread_id ?? null,
        }
      : null,
  );
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showcaseStatus, setShowcaseStatus] = useState<ShowcaseStatusResponse | null>(null);
  const [exportingShowcase, setExportingShowcase] = useState(false);
  const [triageStatus, setTriageStatus] = useState<TriageStatusResponse | null>(null);
  const [notifStatus, setNotifStatus] = useState<TelegramNotificationStatus | null>(null);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [telegramResult, setTelegramResult] = useState<TelegramTestResponse | null>(null);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatusResponse | null>(null);
  const [startingPreviewScan, setStartingPreviewScan] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const previewNoticeTimerRef = useRef<number | null>(null);

  const showPreviewNotice = useCallback((message: string) => {
    if (previewNoticeTimerRef.current !== null) {
      window.clearTimeout(previewNoticeTimerRef.current);
    }
    setPreviewNotice(message);
    previewNoticeTimerRef.current = window.setTimeout(() => {
      setPreviewNotice(null);
      previewNoticeTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (previewNoticeTimerRef.current !== null) {
        window.clearTimeout(previewNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (syncStatus?.settings) {
      setForm({
        ...syncStatus.settings,
        wantlist_restock_only_alerts:
          syncStatus.settings.wantlist_restock_only_alerts ?? true,
        wantlist_grail_tracked_low_alerts:
          syncStatus.settings.wantlist_grail_tracked_low_alerts ?? true,
        telegram_enabled: syncStatus.settings.telegram_enabled ?? true,
        telegram_chat_id: syncStatus.settings.telegram_chat_id ?? "",
        telegram_thread_id: syncStatus.settings.telegram_thread_id ?? null,
      });
    }
  }, [syncStatus?.settings]);

  const refreshNotifStatus = useCallback(() => {
    api
      .getWantlistNotificationStatus()
      .then((res) => setNotifStatus(res))
      .catch(() => {
        // Ignore if unavailable in older mock environments
      });
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getShowcaseStatus()
      .then((res) => {
        if (active) setShowcaseStatus(res);
      })
      .catch(() => {
        // Ignore if unavailable in older mock environments
      });
    api
      .getPreviewStatus()
      .then((res) => {
        if (active) setPreviewStatus(res);
      })
      .catch(() => {
        // Ignore if unavailable in older mock environments
      });
    api
      .getTriageStatus()
      .then((res) => {
        if (active) setTriageStatus(res);
      })
      .catch(() => {
        // Ignore if unavailable in older mock environments
      });
    api
      .getWantlistNotificationStatus()
      .then((res) => {
        if (active) setNotifStatus(res);
      })
      .catch(() => {
        // Ignore if unavailable in older mock environments
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!previewStatus?.progress.running) return;
    let active = true;
    let inFlight = false;
    let timer = 0;
    const poll = () => {
      if (!active || inFlight || document.hidden) return;
      inFlight = true;
      api
        .getPreviewStatus()
        .then((res) => {
          if (!active) return;
          setPreviewStatus(res);
          if (!res.progress.running) {
            active = false;
            window.clearInterval(timer);
            showPreviewNotice("Preview scan finished");
          }
        })
        .catch(() => {
          // Keep polling silently
        })
        .finally(() => {
          inFlight = false;
        });
    };
    timer = window.setInterval(poll, 3000);
    const onVisibility = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [previewStatus?.progress.running, showPreviewNotice]);

  const handleScanPreviews = async (force = false) => {
    setStartingPreviewScan(true);
    setError(null);
    try {
      const next = await api.triggerPreviewBackfill(force);
      setPreviewStatus(next);
      if (next.progress.running) {
        showPreviewNotice(`Scanning ${next.progress.total} missing/partial releases...`);
      } else if (next.progress.total === 0) {
        showPreviewNotice("All non-manual releases are already matched");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start preview scan");
    } finally {
      setStartingPreviewScan(false);
    }
  };

  const handleExportShowcase = async () => {
    setExportingShowcase(true);
    setError(null);
    try {
      const next = await api.triggerShowcaseExport();
      setShowcaseStatus(next);
      setToast("Showcase exported");
      setTimeout(() => setToast(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export showcase");
    } finally {
      setExportingShowcase(false);
    }
  };

  const running = syncStatus?.progress.running ?? false;
  const pct =
    running && syncStatus?.progress.total
      ? Math.round((syncStatus.progress.current / syncStatus.progress.total) * 100)
      : 0;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateSettings(form);
      setForm({
        ...updated,
        wantlist_restock_only_alerts: updated.wantlist_restock_only_alerts ?? true,
        wantlist_grail_tracked_low_alerts: updated.wantlist_grail_tracked_low_alerts ?? true,
        telegram_enabled: updated.telegram_enabled ?? true,
        telegram_chat_id: updated.telegram_chat_id ?? "",
        telegram_thread_id: updated.telegram_thread_id ?? null,
      });
      onSettingsSaved(updated);
      refreshNotifStatus();
      setTelegramError(null);
      setToast("Settings saved");
      setTimeout(() => setToast(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleTestTelegram = async () => {
    setTestingTelegram(true);
    setTelegramError(null);
    setTelegramResult(null);
    try {
      const res = await api.sendTestTelegramAlert();
      setTelegramResult(res);
    } catch (err) {
      setTelegramError(err instanceof Error ? err.message : "Failed to send test alert");
    } finally {
      setTestingTelegram(false);
      refreshNotifStatus();
    }
  };

  const savedTelegramChatId = (syncStatus?.settings?.telegram_chat_id ?? "").trim();
  const savedTelegramThreadId = syncStatus?.settings?.telegram_thread_id ?? null;
  const telegramTargetDirty =
    (form?.telegram_chat_id ?? "").trim() !== savedTelegramChatId ||
    (form?.telegram_thread_id ?? null) !== savedTelegramThreadId;

  const telegramStatusBadge = !notifStatus?.bot_configured
    ? {
        label: "Bot Token Needed",
        cls: "border-ink/[0.16] bg-canvas-deep text-muted",
      }
    : !notifStatus.chat_configured
      ? {
          label: "Chat ID Needed",
          cls: "border-accent/40 bg-accent/10 text-accent",
        }
      : !notifStatus.enabled
        ? {
            label: "Paused",
            cls: "border-accent/35 bg-accent/10 text-accent",
          }
        : {
            label: "Ready",
            cls: "border-gain/35 bg-gain/10 text-gain",
          };

  return (
    <div className="space-y-5 pb-8 sm:space-y-8">
      {error && (
        <div className="rounded-[2px] border border-loss/40 border-l-2 border-l-loss bg-loss/10 px-4 py-3 text-xs text-[#f0b4ab]">
          {error}
        </div>
      )}

      {/* Sync Controls */}
      <section className="border-b border-ink/[0.12] pb-5 sm:pb-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
              Discogs Sync &amp; Price Refresh
            </h2>
            <p className="mt-1 font-mono text-[11px] text-muted">
              Account: <span className="text-ink">{syncStatus?.discogs_username || "—"}</span> ·{" "}
              {syncStatus?.discogs_configured ? (
                <span className="text-gain">Token configured</span>
              ) : (
                <span className="text-loss">Token missing</span>
              )}{" "}
              · Scheduler:{" "}
              <span className={syncStatus?.scheduler_active ? "text-gain" : "text-dim"}>
                {syncStatus?.scheduler_active ? "Active" : "Paused"}
              </span>
            </p>
          </div>
          <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:gap-2">
            <button
              type="button"
              disabled={running || !syncStatus?.discogs_configured}
              onClick={() => onTriggerSync("light")}
              className="inline-flex items-center justify-center gap-1.5 rounded-[2px] border border-ink/[0.16] px-2 py-1.5 font-mono text-[10px] text-ink/90 transition hover:border-accent/50 hover:text-accent disabled:opacity-40 sm:px-3 sm:py-2 sm:text-[11px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${running ? "animate-spin" : ""}`} />
              Light Sync (~5s)
            </button>
            <button
              type="button"
              disabled={running || !syncStatus?.discogs_configured}
              onClick={() => onTriggerSync("prices")}
              className="inline-flex items-center justify-center gap-1.5 rounded-[2px] border border-[#89b4c4]/45 bg-[#89b4c4]/10 px-2 py-1.5 font-mono text-[10px] text-[#89b4c4] transition hover:bg-[#89b4c4]/20 disabled:opacity-40 sm:px-3 sm:py-2 sm:text-[11px]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Refresh All Prices (~2m)
            </button>
            <button
              type="button"
              disabled={running || !syncStatus?.discogs_configured}
              onClick={() => onTriggerSync("full")}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-[2px] bg-accent px-3.5 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-canvas transition hover:bg-[#e0ae66] disabled:opacity-40 sm:col-span-1 sm:py-2"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${running ? "animate-spin" : ""}`} />
              Full Sync + Prices
            </button>
          </div>
        </div>

        {running && (
          <div className="mt-4 border-l-2 border-accent bg-surface/65 px-4 py-3">
            <div className="mb-1.5 flex items-center justify-between text-xs text-ink">
              <span>{syncStatus?.progress.message || "Running..."}</span>
              <span className="font-mono text-accent tabular-nums">
                {syncStatus?.progress.current}/{syncStatus?.progress.total} ({pct}%)
              </span>
            </div>
            <div className="h-[2px] w-full overflow-hidden bg-ink/[0.12]">
              <div
                className="h-full bg-accent transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Keyless Core vs. Optional AI */}
      <section
        data-testid="keyless-vs-ai-panel"
        className="border-b border-ink/[0.12] pb-5 sm:pb-7"
      >
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
              Keyless Core vs. Optional AI
            </h2>
            <p className="mt-1 text-xs text-muted">
              Every core listening-room feature runs with only a Discogs token — LLM keys are strictly opt-in.
            </p>
          </div>
          {triageStatus?.llm_configured ? (
            <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-gain/35 bg-gain/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.05em] text-gain">
              <Check className="h-3 w-3" />
              Configured ({triageStatus.llm_model})
            </span>
          ) : (
            <span className="inline-flex items-center rounded-[2px] border border-ink/[0.14] bg-canvas-deep px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.05em] text-muted">
              Optional — Not Configured
            </span>
          )}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-[2px] border border-gain/25 bg-surface/45 px-4 py-3.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-gain">
              Included with Discogs Token Only (Zero AI Keys)
            </p>
            <ul className="mt-2.5 space-y-1.5 text-xs text-ink/90">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Collection sync &amp; walnut shelves</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Gatefold vinyl physics &amp; pressing overrides</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Numbered editions tracking</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Deterministic HD cover search (iTunes, Deezer, Discogs Master)</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Apple Music 30s/90s track previews</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Wantlist price monitor &amp; restock alerts</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Manual ledger &amp; direct receipt archiving</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gain" />
                <span>Zero-API static showcase export</span>
              </li>
            </ul>
          </div>
          <div className="rounded-[2px] border border-ink/[0.12] bg-surface/45 px-4 py-3.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-accent">
              Optional AI Add-ons (LLM_API_KEY)
            </p>
            <ul className="mt-2.5 space-y-1.5 text-xs text-ink/90">
              <li className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>AI Receipt Intake &amp; Pre-order OCR</span>
              </li>
              <li className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>AI Franchise Auto-Tagging</span>
              </li>
              <li className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>AI Preview Fallback</span>
              </li>
            </ul>
            <p className="mt-3 border-t border-ink/[0.08] pt-2.5 font-mono text-[10px] leading-relaxed text-dim">
              Supports OpenRouter, any OpenAI-compatible API, or local Ollama via{" "}
              <span className="text-muted">LLM_BASE_URL</span> &amp;{" "}
              <span className="text-muted">LLM_MODEL</span>.
            </p>
          </div>
        </div>
      </section>

      {/* Settings Form */}
      {form && (
        <section className="border-b border-ink/[0.12] pb-5 sm:pb-7">
          <div className="mb-4 flex items-center justify-between gap-2 sm:mb-5">
            <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
              Scheduler &amp; Valuation Settings
            </h2>
            {toast && (
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-gain/35 bg-gain/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] text-gain">
                <Check className="h-3 w-3" /> {toast}
              </span>
            )}
          </div>
          <form onSubmit={handleSave} className="space-y-6">
            <div className="max-w-md border-b border-ink/[0.1] pb-5">
              <label
                htmlFor="settings-archive-title"
                className="block font-mono text-[10px] uppercase tracking-[0.06em] text-dim"
              >
                Archive Title
              </label>
              <input
                id="settings-archive-title"
                type="text"
                maxLength={80}
                placeholder="Vinyl Archive"
                value={form.archive_title ?? ""}
                onChange={(e) => setForm({ ...form, archive_title: e.target.value })}
                className="mt-1.5 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-3 py-2 text-sm text-ink placeholder:text-dim focus:border-accent focus:outline-none"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                Shared across the dashboard header, browser tab, and exported static showcase. Leave
                blank to reset to default.
              </p>
            </div>

            <div className="max-w-xl border-b border-ink/[0.1] pb-5">
              <label className="flex items-center gap-2.5 text-xs text-ink/90">
                <input
                  type="checkbox"
                  checked={form.show_non_vinyl ?? false}
                  onChange={(e) => setForm({ ...form, show_non_vinyl: e.target.checked })}
                  className="accent-[#d6a054]"
                />
                Show CDs, cassettes &amp; other non-vinyl releases
              </label>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                Off keeps the shelf, stats, and static showcase vinyl-only. Collector DNA always
                counts vinyl pressings only.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              <label className="order-1 col-span-2 flex items-center gap-2.5 border-b border-ink/[0.1] pb-2 text-xs text-ink/90 sm:order-none sm:col-span-1">
                <input
                  type="checkbox"
                  checked={form.scheduler_enabled}
                  onChange={(e) => setForm({ ...form, scheduler_enabled: e.target.checked })}
                  className="accent-[#d6a054]"
                />
                Enable daily auto-sync ({syncStatus?.timezone || "local"})
              </label>

              <label className="order-2 block sm:order-none">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                  Daily Sync Time (HH:MM)
                </span>
                <div className="mt-1 flex gap-2">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={form.daily_sync_hour}
                    onChange={(e) =>
                      setForm({ ...form, daily_sync_hour: Number(e.target.value) })
                    }
                    className="min-w-0 flex-1 rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none sm:w-20 sm:flex-none"
                  />
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={form.daily_sync_minute}
                    onChange={(e) =>
                      setForm({ ...form, daily_sync_minute: Number(e.target.value) })
                    }
                    className="min-w-0 flex-1 rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none sm:w-20 sm:flex-none"
                  />
                </div>
              </label>

              <label className="order-4 col-span-2 block sm:order-none sm:col-span-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                  Price Refresh Cadence
                </span>
                <select
                  value={form.price_refresh_mode}
                  onChange={(e) =>
                    setForm({ ...form, price_refresh_mode: e.target.value as PriceRefreshMode })
                  }
                  className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="daily">Daily full (~1.8 min/day, recommended)</option>
                  <option value="weekly">Weekly full</option>
                  <option value="rolling">Daily rolling batch</option>
                </select>
              </label>

              <label className="order-3 block sm:order-none">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                  Placeholder Floor (USD)
                </span>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  value={form.price_floor_usd}
                  onChange={(e) =>
                    setForm({ ...form, price_floor_usd: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>

              {form.price_refresh_mode === "weekly" && (
                <label className="order-5 col-span-2 block sm:order-none sm:col-span-1">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    Weekly Refresh Day
                  </span>
                  <select
                    value={form.price_refresh_weekday}
                    onChange={(e) =>
                      setForm({ ...form, price_refresh_weekday: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    {WEEKDAYS.map((day, idx) => (
                      <option key={day} value={idx}>
                        {day}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {form.price_refresh_mode === "rolling" && (
                <label className="order-5 col-span-2 block sm:order-none sm:col-span-1">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    Rolling Batch Size
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={form.rolling_batch_size}
                    onChange={(e) =>
                      setForm({ ...form, rolling_batch_size: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </label>
              )}
            </div>

            <div>
              <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-dim">
                FX Rates to USD
              </span>
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {Object.entries(form.fx_rates).map(([code, rate]) => (
                  <label key={code} className="block">
                    <span className="font-mono text-[10px] font-medium text-muted">{code}</span>
                    <input
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      disabled={code === "USD"}
                      value={rate}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          fx_rates: {
                            ...form.fx_rates,
                            [code]: Number(e.target.value),
                          },
                        })
                      }
                      className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none disabled:opacity-50"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="border-t border-ink/[0.08] pt-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-serif text-base font-medium text-ink">
                    Wantlist Price Monitor
                  </h3>
                  <p className="text-[11px] text-muted">
                    Tiered background polling via Discogs marketplace stats (change-only history).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!syncStatus?.discogs_configured}
                  onClick={onRefreshWantlistBaseline}
                  className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#89b4c4]/45 bg-[#89b4c4]/10 px-3 py-1.5 font-mono text-[11px] text-[#89b4c4] transition hover:bg-[#89b4c4]/20 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Run Silent Baseline Seed
                </button>
              </div>
              <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-ink/[0.1] pb-3">
                <label className="flex items-center gap-2.5 text-xs text-ink/90">
                  <input
                    type="checkbox"
                    checked={form.wantlist_monitor_enabled}
                    onChange={(e) =>
                      setForm({ ...form, wantlist_monitor_enabled: e.target.checked })
                    }
                    className="accent-[#d6a054]"
                  />
                  Enable monitor
                </label>
                <label className="flex items-center gap-2.5 text-xs text-ink/90">
                  <input
                    type="checkbox"
                    checked={form.wantlist_restock_only_alerts ?? true}
                    onChange={(e) =>
                      setForm({ ...form, wantlist_restock_only_alerts: e.target.checked })
                    }
                    className="accent-[#d6a054]"
                  />
                  Restock alerts only (0 → 1+)
                </label>
                <label
                  className="flex items-center gap-2.5 text-xs text-ink/90"
                  title="Also alert on High-priority (Grail) items when the lowest listing beats the previous tracked low by at least 5% and $5."
                >
                  <input
                    type="checkbox"
                    checked={form.wantlist_grail_tracked_low_alerts ?? true}
                    onChange={(e) =>
                      setForm({ ...form, wantlist_grail_tracked_low_alerts: e.target.checked })
                    }
                    className="accent-[#d6a054]"
                  />
                  Grail tracked lows (≥5% &amp; ≥$5)
                </label>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    High Interval (min)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={form.wantlist_high_interval_minutes}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        wantlist_high_interval_minutes: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    Normal Interval (min)
                  </span>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={form.wantlist_normal_interval_minutes}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        wantlist_normal_interval_minutes: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    Drop Alert Threshold (%)
                  </span>
                  <input
                    type="number"
                    step="1"
                    min={1}
                    max={95}
                    value={form.wantlist_drop_pct_threshold}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        wantlist_drop_pct_threshold: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    Alert Cooldown (hrs)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={form.wantlist_alert_cooldown_hours}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        wantlist_alert_cooldown_hours: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </label>
              </div>
            </div>

            <div className="border-t border-ink/[0.08] pt-5">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-serif text-base font-medium text-ink">
                      Telegram Push Alerts
                    </h3>
                    <span
                      className={`inline-flex items-center rounded-[2px] border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] ${telegramStatusBadge.cls}`}
                    >
                      {telegramStatusBadge.label}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    Send cover-art wantlist deal alerts (with automatic text fallback) to a Telegram chat or forum topic.
                  </p>
                </div>
                <div className="flex flex-col items-start gap-1 sm:items-end">
                  <button
                    type="button"
                    disabled={
                      !notifStatus?.bot_configured ||
                      !notifStatus?.chat_configured ||
                      testingTelegram ||
                      telegramTargetDirty
                    }
                    onClick={handleTestTelegram}
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#89b4c4]/45 bg-[#89b4c4]/10 px-3 py-1.5 font-mono text-[11px] text-[#89b4c4] transition hover:bg-[#89b4c4]/20 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {testingTelegram ? "Sending..." : "Send Test Alert"}
                  </button>
                  {telegramTargetDirty && (
                    <span className="font-mono text-[10px] text-accent">
                      Save settings first to test changes
                    </span>
                  )}
                </div>
              </div>

              <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-ink/[0.1] pb-3">
                <label className="flex items-center gap-2.5 text-xs text-ink/90">
                  <input
                    type="checkbox"
                    checked={form.telegram_enabled ?? true}
                    onChange={(e) =>
                      setForm({ ...form, telegram_enabled: e.target.checked })
                    }
                    className="accent-[#d6a054]"
                  />
                  Enable Telegram wantlist alerts
                </label>
                {notifStatus?.chat_id_source === "env" && notifStatus.chat_id_masked && (
                  <span className="font-mono text-[10px] text-dim">
                    Env Chat ID: {notifStatus.chat_id_masked}
                  </span>
                )}
                {notifStatus?.thread_id_source === "env" &&
                  notifStatus.effective_thread_id !== null && (
                    <span className="font-mono text-[10px] text-dim">
                      Env Topic ID: {notifStatus.effective_thread_id}
                    </span>
                  )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    Chat ID
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder={
                      notifStatus?.chat_id_source === "env" && notifStatus.chat_id_masked
                        ? `Using env (${notifStatus.chat_id_masked})`
                        : "-1001234567890"
                    }
                    value={form.telegram_chat_id ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, telegram_chat_id: e.target.value })
                    }
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink placeholder:text-dim focus:border-accent focus:outline-none"
                  />
                  <span className="mt-1 block text-[10px] text-dim">
                    Overrides TELEGRAM_CHAT_ID when set; leave blank to inherit env.
                  </span>
                </label>
                <label className="block">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
                    Topic / Thread ID (optional)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={2147483647}
                    placeholder={
                      notifStatus?.thread_id_source === "env" &&
                      notifStatus.effective_thread_id !== null
                        ? `Using env (${notifStatus.effective_thread_id})`
                        : "Optional forum topic ID"
                    }
                    value={form.telegram_thread_id ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      setForm({
                        ...form,
                        telegram_thread_id: raw === "" ? null : Number(raw),
                      });
                    }}
                    className="mt-1 w-full rounded-[2px] border border-ink/[0.16] bg-canvas-deep px-2.5 py-2 font-mono text-xs text-ink placeholder:text-dim focus:border-accent focus:outline-none"
                  />
                  <span className="mt-1 block text-[10px] text-dim">
                    Blank clears override (inherits TELEGRAM_THREAD_ID if set).
                  </span>
                </label>
              </div>

              {!notifStatus?.bot_configured && (
                <div className="mt-4 rounded-[2px] border border-ink/[0.12] bg-surface/45 px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">
                  Bot token is env-only and never stored in SQLite. Set{" "}
                  <code className="font-mono text-[10px] text-ink">TELEGRAM_ENV_FILE</code> or{" "}
                  <code className="font-mono text-[10px] text-ink">TELEGRAM_BOT_TOKEN</code>{" "}
                  (plus optional{" "}
                  <code className="font-mono text-[10px] text-ink">TELEGRAM_CHAT_ID</code>,{" "}
                  <code className="font-mono text-[10px] text-ink">TELEGRAM_THREAD_ID</code>,{" "}
                  <code className="font-mono text-[10px] text-ink">APP_PUBLIC_URL</code>) and
                  restart the container.
                </div>
              )}

              {telegramResult && (
                <div
                  role="status"
                  className="mt-3 rounded-[2px] border border-gain/35 border-l-2 border-l-gain bg-gain/10 px-3.5 py-2 text-xs text-gain"
                >
                  {telegramResult.detail}
                  {telegramResult.sent_at && (
                    <span className="ml-2 font-mono text-[10px] text-gain/80">
                      {telegramResult.sent_at.slice(0, 19).replace("T", " ")}
                    </span>
                  )}
                </div>
              )}

              {telegramError && (
                <div
                  role="alert"
                  className="mt-3 rounded-[2px] border border-loss/40 border-l-2 border-l-loss bg-loss/10 px-3.5 py-2 text-xs text-[#f0b4ab]"
                >
                  {telegramError}
                </div>
              )}

              {notifStatus?.last_status && (
                <p className="mt-3 font-mono text-[10px] text-muted">
                  Last delivery:{" "}
                  <span
                    className={
                      notifStatus.last_status === "sent"
                        ? "text-gain"
                        : notifStatus.last_status === "failed"
                          ? "text-loss"
                          : "text-dim"
                    }
                  >
                    {notifStatus.last_status}
                  </span>
                  {notifStatus.last_sent_at && (
                    <> · {notifStatus.last_sent_at.slice(0, 19).replace("T", " ")}</>
                  )}
                  {notifStatus.last_error && (
                    <span className="ml-1 text-loss">— {notifStatus.last_error}</span>
                  )}
                </p>
              )}
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-[2px] bg-accent px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-canvas transition hover:bg-[#e0ae66] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Settings"}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Backup & Export */}
      <section className="border-b border-ink/[0.12] pb-5 sm:pb-7">
        <h2 className="mb-1 font-serif text-lg font-medium text-ink sm:text-xl">
          Backup &amp; Export
        </h2>
        <p className="mb-4 text-xs text-muted">
          Download portable snapshots of your purchase ledger, preorders, unassigned purchases, and price history.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <a
            href="/api/export/json"
            download
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-ink/[0.16] px-3.5 py-2 font-mono text-[11px] text-ink/90 transition hover:border-accent/50 hover:text-accent"
          >
            <Download className="h-3.5 w-3.5" />
            Download JSON Backup
          </a>
          <a
            href="/api/export/csv"
            download
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-ink/[0.16] px-3.5 py-2 font-mono text-[11px] text-ink/90 transition hover:border-accent/50 hover:text-accent"
          >
            <Download className="h-3.5 w-3.5" />
            Download Purchases CSV
          </a>
        </div>
      </section>

      {showcaseStatus?.enabled && (
        <section className="border-b border-ink/[0.12] pb-5 sm:pb-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
                Static Showcase Export
              </h2>
              <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                {showcaseStatus.record_count} records · {showcaseStatus.cover_count} local covers ·{" "}
                Bundle:{" "}
                <span className={showcaseStatus.bundle_synced ? "text-gain" : "text-dim"}>
                  {showcaseStatus.bundle_synced ? "Synced" : "Pending"}
                </span>
                {showcaseStatus.last_exported_at && (
                  <> · Updated {showcaseStatus.last_exported_at.slice(0, 19).replace("T", " ")}</>
                )}
              </p>
              {showcaseStatus.last_error && (
                <p className="mt-1 text-xs text-loss">{showcaseStatus.last_error}</p>
              )}
            </div>
            <button
              type="button"
              disabled={exportingShowcase}
              onClick={handleExportShowcase}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-ink/[0.16] px-3.5 py-2 font-mono text-[11px] text-ink/90 transition hover:border-accent/50 hover:text-accent disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${exportingShowcase ? "animate-spin" : ""}`} />
              {exportingShowcase ? "Exporting..." : "Rebuild Now"}
            </button>
          </div>
        </section>
      )}

      {previewStatus && (
        <section className="border-b border-ink/[0.12] pb-5 sm:pb-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="flex items-center gap-2 font-serif text-lg font-medium text-ink sm:text-xl">
                  <Music2 className="h-4 w-4 text-accent" />
                  Track Previews (Apple Music)
                </h2>
                {previewNotice && (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1 rounded-[2px] border border-gain/35 bg-gain/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] text-gain"
                  >
                    <Check className="h-3 w-3" /> {previewNotice}
                  </span>
                )}
              </div>
              <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                Matched: <span className="text-gain">{previewStatus.matched_releases}</span> ·{" "}
                Partial: <span className="text-accent">{previewStatus.partial_releases}</span> ·{" "}
                Unmatched: <span className="text-loss">{previewStatus.unmatched_releases}</span> ·{" "}
                Unchecked: <span className="text-dim">{previewStatus.unchecked_releases}</span> ·{" "}
                {(previewStatus.unavailable_releases ?? 0) > 0 && (
                  <>
                    Unavailable:{" "}
                    <span className="text-muted">{previewStatus.unavailable_releases}</span> ·{" "}
                  </>
                )}
                Tracks: {previewStatus.matched_tracks}/{previewStatus.total_tracks}
              </p>
            </div>
            <button
              type="button"
              disabled={startingPreviewScan || previewStatus.progress.running}
              onClick={() => handleScanPreviews(false)}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-ink/[0.16] px-3.5 py-2 font-mono text-[11px] text-ink/90 transition hover:border-accent/50 hover:text-accent disabled:opacity-40"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  startingPreviewScan || previewStatus.progress.running ? "animate-spin" : ""
                }`}
              />
              {previewStatus.progress.running ? "Scanning..." : "Scan Missing Previews"}
            </button>
          </div>

          {previewStatus.progress.running && (
            <div className="mt-4 border-l-2 border-accent bg-surface/65 px-4 py-3">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-ink">
                <span className="truncate">
                  {previewStatus.progress.current_title || "Scanning iTunes previews..."}
                </span>
                <span className="shrink-0 font-mono text-accent tabular-nums">
                  {previewStatus.progress.processed}/{previewStatus.progress.total}
                </span>
              </div>
              <div className="h-[2px] w-full overflow-hidden bg-ink/[0.12]">
                <div
                  className="h-full bg-accent transition-all duration-300"
                  style={{
                    width: `${
                      previewStatus.progress.total > 0
                        ? Math.round(
                            (previewStatus.progress.processed / previewStatus.progress.total) * 100,
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {previewStatus.progress.last_error && (
            <p className="mt-2 text-xs text-loss">{previewStatus.progress.last_error}</p>
          )}

          <PreviewCurationPanel
            status={previewStatus}
            onStatusUpdated={setPreviewStatus}
            onToast={(msg) => {
              showPreviewNotice(msg);
              setToast(msg);
              setTimeout(() => setToast(null), 3000);
            }}
            onError={setError}
          />
        </section>
      )}

      {/* Sync Run Log */}
      <section>
        <h2 className="mb-3 font-serif text-lg font-medium text-ink sm:text-xl">
          Recent Sync Runs
        </h2>
        {runs.length === 0 ? (
          <p className="py-6 text-center text-xs text-dim">No sync runs recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-ink/[0.12] font-mono text-[10px] uppercase tracking-[0.08em] text-dim">
                  <th className="py-2.5 pr-3 font-medium">Job</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Started</th>
                  <th className="px-3 py-2.5 text-right font-medium">Items</th>
                  <th className="px-3 py-2.5 text-right font-medium">Deep</th>
                  <th className="px-3 py-2.5 text-right font-medium">Prices</th>
                  <th className="px-3 py-2.5 text-right font-medium">New</th>
                  <th className="py-2.5 pl-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/[0.08]">
                {runs.map((r) => (
                  <tr key={r.id} className="transition hover:bg-surface/50">
                    <td className="py-2.5 pr-3 font-mono text-ink">{r.job_type}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${
                          r.status === "success"
                            ? "border-gain/35 bg-gain/10 text-gain"
                            : r.status === "failed"
                              ? "border-loss/35 bg-loss/10 text-loss"
                              : "border-accent/35 bg-accent/10 text-accent"
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-muted">
                      {r.started_at.slice(0, 19).replace("T", " ")}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink/90 tabular-nums">
                      {r.items_synced}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink/90 tabular-nums">
                      {r.deep_fetched}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink/90 tabular-nums">
                      {r.prices_refreshed}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink/90 tabular-nums">
                      {r.new_releases}
                    </td>
                    <td className="max-w-[260px] truncate py-2.5 pl-3 text-[11px] text-muted">
                      {r.error_message || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
