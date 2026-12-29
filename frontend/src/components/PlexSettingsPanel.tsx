import { Check, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { PlexServer, PlexStatus } from "../types";

const PIN_POLL_MS = 2000;
const PIN_TIMEOUT_MS = 10 * 60 * 1000;
const MATCH_POLL_MS = 2000;

type SignInStep = "opening" | "waiting" | "connecting";

const PRIMARY_BTN =
  "inline-flex items-center gap-1.5 rounded-[2px] bg-accent px-3.5 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-canvas transition hover:bg-[#e0ae66] disabled:opacity-50";
const SECONDARY_BTN =
  "inline-flex items-center gap-1.5 rounded-[2px] border border-ink/[0.16] px-3 py-1.5 font-mono text-[11px] text-ink/90 transition hover:border-ink/40 hover:text-ink disabled:opacity-40";

/** Sign in with Plex, pick a server, and link collection releases to its albums. */
export function PlexSettingsPanel() {
  const [status, setStatus] = useState<PlexStatus | null>(null);
  const [servers, setServers] = useState<PlexServer[] | null>(null);
  const [choosingServer, setChoosingServer] = useState(false);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [signInStep, setSignInStep] = useState<SignInStep | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pinTimer = useRef<number | null>(null);
  const popupRef = useRef<Window | null>(null);
  // Status reads that overlap a change are dropped, so a slow poll can't undo it.
  const writes = useRef({ latest: 0, pending: 0, finished: 0 });

  const write = useCallback(async (request: () => Promise<PlexStatus>) => {
    const w = writes.current;
    const id = ++w.latest;
    w.pending += 1;
    try {
      const next = await request();
      if (id === w.latest) setStatus(next);
    } finally {
      w.pending -= 1;
      w.finished += 1;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    const w = writes.current;
    const finished = w.finished;
    const next = await api.getPlexStatus();
    if (w.pending === 0 && w.finished === finished) setStatus(next);
  }, []);

  const stopPinPolling = useCallback(() => {
    if (pinTimer.current !== null) window.clearInterval(pinTimer.current);
    pinTimer.current = null;
    popupRef.current?.close();
    popupRef.current = null;
    setAuthUrl(null);
  }, []);

  const cancelSignIn = () => {
    stopPinPolling();
    setSignInStep(null);
  };

  const loadServers = useCallback(async () => {
    try {
      const res = await api.listPlexServers();
      setServers(res.servers);
      return res.servers;
    } catch (e) {
      setError((e as Error).message);
      return [];
    }
  }, []);

  const chooseServer = useCallback(
    async (serverId: string) => {
      setBusy(true);
      setError(null);
      try {
        await write(() => api.selectPlexServer(serverId));
        setChoosingServer(false);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [write],
  );

  useEffect(() => {
    refreshStatus().catch((e: Error) => setError(e.message));
    return stopPinPolling;
  }, [refreshStatus, stopPinPolling]);

  const needsServer = Boolean(status?.signed_in && !status.server_id);
  useEffect(() => {
    if (signInStep === "connecting") return;
    if ((needsServer || choosingServer) && servers === null) void loadServers();
  }, [needsServer, choosingServer, servers, loadServers, signInStep]);

  useEffect(() => {
    if (!status?.matching) return;
    const timer = window.setInterval(() => {
      refreshStatus().catch(() => {});
    }, MATCH_POLL_MS);
    return () => window.clearInterval(timer);
  }, [status?.matching, refreshStatus]);

  const signIn = async () => {
    setError(null);
    setSignInStep("opening");
    // Open the window inside the click so popup blockers allow it, then point it at Plex.
    popupRef.current = window.open("", "plex-sign-in", "width=520,height=720");
    try {
      const pin = await api.startPlexSignIn();
      setAuthUrl(pin.auth_url);
      setSignInStep("waiting");
      if (popupRef.current) popupRef.current.location.href = pin.auth_url;
      const startedAt = Date.now();
      let checking = false;
      pinTimer.current = window.setInterval(async () => {
        if (checking) return;
        if (Date.now() - startedAt > PIN_TIMEOUT_MS) {
          cancelSignIn();
          setError("Plex sign-in timed out. Try again.");
          return;
        }
        checking = true;
        try {
          const res = await api.checkPlexSignIn(pin.pin_id);
          if (!res.signed_in) return;
          // Say so straight away; finding and connecting the server takes a few seconds.
          setSignInStep("connecting");
          stopPinPolling();
          setStatus(await api.getPlexStatus());
          const list = await loadServers();
          if (list.length === 1) await chooseServer(list[0].id);
          setSignInStep(null);
        } catch (e) {
          cancelSignIn();
          setError((e as Error).message);
        } finally {
          checking = false;
        }
      }, PIN_POLL_MS);
    } catch (e) {
      cancelSignIn();
      setError((e as Error).message);
    }
  };

  const run = async (action: () => Promise<PlexStatus>) => {
    setBusy(true);
    setError(null);
    try {
      await write(action);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Ticks at once; the server catches up behind it, and a failure puts it back.
  const setPublicLinks = async (enabled: boolean) => {
    setError(null);
    setStatus((s) => (s ? { ...s, public_links: enabled } : s));
    try {
      await write(() => api.setPlexPublicLinks(enabled));
    } catch (e) {
      setStatus((s) => (s ? { ...s, public_links: !enabled } : s));
      setError((e as Error).message);
    }
  };

  const disconnect = () =>
    run(async () => {
      const next = await api.disconnectPlex();
      setServers(null);
      setChoosingServer(false);
      return next;
    });

  const serverPicker = servers && (
    <div className="mt-3 max-w-xl space-y-2" data-testid="plex-server-picker">
      <p className="text-xs text-ink/90">Choose the Plex server that has your music:</p>
      {servers.length === 0 && (
        <p className="text-[11px] text-muted">This Plex account can't see any servers.</p>
      )}
      {servers.map((s) => (
        <button
          key={s.id}
          type="button"
          disabled={busy}
          onClick={() => void chooseServer(s.id)}
          className="flex w-full items-center justify-between gap-3 rounded-[2px] border border-ink/[0.12] bg-surface/45 px-3 py-2 text-left transition hover:border-accent/60 disabled:opacity-50"
        >
          <span className="truncate text-sm text-ink">{s.name}</span>
          <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.06em] text-dim">
            {s.owned ? "Your server" : "Shared with you"}
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <section className="border-b border-ink/[0.12] pb-5 sm:pb-7" data-testid="plex-settings">
      <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">Plex</h2>
      <p className="mt-1 max-w-2xl text-xs text-muted">
        Link records to the same albums on your Plex server, so a record's page can open the full
        album in Plex. Read-only: nothing on your Plex server is changed, and Plex albums are never
        added to this collection.
      </p>

      {!status ? (
        <p className="mt-3 text-xs text-muted">Loading Plex status…</p>
      ) : signInStep === "connecting" ? (
        <p role="status" className="mt-3 inline-flex items-center gap-2 text-xs text-ink/90">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
          Signed in to Plex. Connecting to your server…
        </p>
      ) : !status.signed_in ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {signInStep === "opening" ? (
            <span role="status" className="inline-flex items-center gap-2 text-xs text-ink/90">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              Opening Plex sign-in…
            </span>
          ) : authUrl ? (
            <>
              <span role="status" className="inline-flex items-center gap-2 text-xs text-ink/90">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                Finish signing in to Plex in the new window…
              </span>
              <a
                href={authUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[11px] text-accent underline-offset-2 hover:underline"
              >
                Open Plex sign-in
              </a>
              <button type="button" onClick={cancelSignIn} className={SECONDARY_BTN}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={() => void signIn()} className={PRIMARY_BTN}>
              Sign in with Plex
            </button>
          )}
        </div>
      ) : needsServer || choosingServer ? (
        <>
          {serverPicker ?? <p className="mt-3 text-xs text-muted">Finding your Plex servers…</p>}
          <div className="mt-3 flex gap-2">
            {choosingServer && (
              <button type="button" onClick={() => setChoosingServer(false)} className={SECONDARY_BTN}>
                Keep {status.server_name}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void disconnect()} className={SECONDARY_BTN}>
              Sign out of Plex
            </button>
          </div>
        </>
      ) : (
        <div className="mt-3 max-w-xl space-y-3">
          <div className="rounded-[2px] border border-ink/[0.12] bg-surface/45 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-[11px] text-ink/90">{status.server_name}</span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-gain/35 bg-gain/10 px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.04em] text-gain">
                <Check className="h-3 w-3" />
                Connected
              </span>
            </div>
            <p className="mt-1.5 text-xs text-ink/90" data-testid="plex-link-summary">
              {status.matching
                ? "Matching your records to Plex albums…"
                : status.matched_at
                  ? `${status.linked_count} of ${status.release_count} records link to a Plex album`
                  : "Not matched yet"}
            </p>
            {status.last_error && <p className="mt-1 text-[11px] text-loss">{status.last_error}</p>}
          </div>

          <label className="flex items-center gap-2.5 text-xs text-ink/90">
            <input
              type="checkbox"
              checked={status.public_links}
              disabled={busy}
              onChange={(e) => void setPublicLinks(e.target.checked)}
              className="accent-[#d6a054]"
            />
            Show "Play on Plex" on the public showcase
          </label>
          <p className="-mt-1.5 text-[11px] leading-relaxed text-muted">
            The links only work for friends you've shared this Plex server with. You always see
            them here.
          </p>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || status.matching}
              onClick={() => void run(api.startPlexMatch)}
              className={SECONDARY_BTN}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${status.matching ? "animate-spin" : ""}`} />
              Match again
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setServers(null);
                setChoosingServer(true);
              }}
              className={SECONDARY_BTN}
            >
              Change server
            </button>
            <button type="button" disabled={busy} onClick={() => void disconnect()} className={SECONDARY_BTN}>
              Disconnect
            </button>
          </div>
        </div>
      )}

      {error && <p className="mt-3 text-[11px] text-loss">{error}</p>}
    </section>
  );
}
