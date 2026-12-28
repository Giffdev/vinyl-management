import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Layout } from "../components/Layout";
import { api } from "../lib/api";
import {
  sendBrowserRestockNotification,
  sendTestBrowserRestockNotification,
  setBrowserNotificationsEnabled,
} from "../lib/restockNotifications";
import { SettingsPage } from "../pages/SettingsPage";
import type { AppSettings, SyncStatus } from "../types";

const BASE_SETTINGS: AppSettings = {
  archive_title: "My Vinyl Room",
  price_floor_usd: 2,
  fx_rates: { USD: 1, CNY: 0.1436, JPY: 0.0068, EUR: 1.08, GBP: 1.27 },
  daily_sync_hour: 3,
  daily_sync_minute: 0,
  price_refresh_mode: "daily",
  price_refresh_weekday: 6,
  rolling_batch_size: 20,
  scheduler_enabled: true,
  wantlist_monitor_enabled: true,
  wantlist_restock_only_alerts: true,
  wantlist_grail_tracked_low_alerts: true,
  wantlist_high_interval_minutes: 5,
  wantlist_normal_interval_minutes: 30,
  wantlist_drop_pct_threshold: 15,
  wantlist_alert_cooldown_hours: 24,
};

const BASE_SYNC_STATUS: SyncStatus = {
  progress: {
    running: false,
    job_type: null,
    phase: null,
    current: 0,
    total: 0,
    started_at: null,
    message: "",
  },
  last_run: null,
  discogs_configured: true,
  discogs_username: "demo",
  scheduler_active: true,
  timezone: "UTC",
  settings: BASE_SETTINGS,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("archiveTitle integration", () => {
  it("renders custom archiveTitle in Layout header and falls back to default", () => {
    const { rerender } = render(
      <Layout
        activeTab="collection"
        onNavigate={vi.fn()}
        archiveTitle="My Vinyl Room"
        inboxCount={0}
        wantlistAlertCount={0}
        syncStatus={BASE_SYNC_STATUS}
        onQuickSync={vi.fn()}
      >
        <div>Body</div>
      </Layout>,
    );
    expect(screen.getByRole("button", { name: "My Vinyl Room" })).toBeInTheDocument();

    rerender(
      <Layout
        activeTab="collection"
        onNavigate={vi.fn()}
        inboxCount={0}
        wantlistAlertCount={0}
        syncStatus={BASE_SYNC_STATUS}
        onQuickSync={vi.fn()}
      >
        <div>Body</div>
      </Layout>,
    );
    expect(screen.getByRole("button", { name: "Vinyl Archive" })).toBeInTheDocument();
  });

  it("displays and saves archive_title in SettingsPage", async () => {
    const updated: AppSettings = { ...BASE_SETTINGS, archive_title: "Listening Room" };
    const updateSpy = vi.spyOn(api, "updateSettings").mockResolvedValue(updated);
    vi.spyOn(api, "getShowcaseStatus").mockResolvedValue({
      enabled: false,
      bundle_synced: false,
      record_count: 0,
      cover_count: 0,
      last_exported_at: null,
      last_error: null,
    });
    vi.spyOn(api, "getPreviewStatus").mockResolvedValue({
      total_releases: 0,
      matched_releases: 0,
      partial_releases: 0,
      unmatched_releases: 0,
      unchecked_releases: 0,
      total_tracks: 0,
      matched_tracks: 0,
      progress: {
        running: false,
        processed: 0,
        total: 0,
        matched_releases: 0,
        partial_releases: 0,
        unmatched_releases: 0,
        current_title: null,
        last_error: null,
        started_at: null,
        finished_at: null,
      },
      unmatched: [],
    });
    vi.spyOn(api, "getTriageStatus").mockResolvedValue({
      llm_configured: false,
      llm_model: "",
    });
    const onSettingsSaved = vi.fn();

    render(
      <SettingsPage
        syncStatus={BASE_SYNC_STATUS}
        runs={[]}
        onTriggerSync={vi.fn()}
        onRefreshWantlistBaseline={vi.fn()}
        onSettingsSaved={onSettingsSaved}
      />,
    );

    const input = screen.getByLabelText("Archive Title") as HTMLInputElement;
    expect(input.value).toBe("My Vinyl Room");

    await userEvent.clear(input);
    await userEvent.type(input, "Listening Room");
    await userEvent.click(screen.getByRole("button", { name: /save settings/i }));

    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ archive_title: "Listening Room" }),
      ),
    );
    await waitFor(() => expect(onSettingsSaved).toHaveBeenCalledWith(updated));
  });

  it("uses custom archiveTitle in restock browser notifications", () => {
    const titles: string[] = [];
    class MockNotification {
      static permission: NotificationPermission = "granted";
      onclick: ((ev: Event) => void) | null = null;
      close = vi.fn();
      constructor(title: string) {
        titles.push(title);
      }
    }
    vi.stubGlobal("Notification", MockNotification);
    setBrowserNotificationsEnabled(true);

    expect(
      sendBrowserRestockNotification(
        { id: 1, title: "OST LP", num_for_sale: 2, new_price: 55 },
        { archiveTitle: "Wax Vault" },
      ),
    ).toBe(true);
    expect(sendTestBrowserRestockNotification(undefined, "Wax Vault")).toBe(true);
    expect(titles).toEqual([
      "Wax Vault — Back in Stock",
      "Wax Vault — Test Restock Alert",
    ]);
  });
});
