import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReleaseCard } from "../components/ReleaseCard";
import { api } from "../lib/api";
import { cachedReleaseDetail, loadReleaseDetail, prefetchReleaseDetail } from "../lib/releaseDetailCache";
import { ReleaseDetailPage } from "../pages/ReleaseDetailPage";
import type { ReleaseDetail } from "../types";

const DEMO: ReleaseDetail = {
  instance_id: 70,
  release_id: 7001,
  folder_id: 1,
  date_added: "2026-10-01T00:00:00Z",
  rating: 3,
  title: "Demo Album",
  artists: ["Demo Artist"],
  year: 2026,
  genres: ["Electronic"],
  styles: [],
  labels: [{ name: "Demo Label", catno: "DEMO-1" }],
  formats: [{ name: "Vinyl", qty: "1", text: "", descriptions: ["LP"] }],
  cover_image: null,
  thumb: null,
  back_cover_image: "https://img.example/demo-back.jpg",
  master_id: null,
  media_condition: null,
  sleeve_condition: null,
  notes_text: null,
  lowest_price: null,
  num_for_sale: null,
  price_updated_at: null,
  track_titles: ["Demo Track"],
  purchase: null,
  valuation: {
    fallback_value: 20,
    value_source: "raw",
    traded_market_value: null,
    last_known_price: null,
    gain_usd: null,
    gain_pct: null,
  },
  tracklist: [{ position: "A1", title: "Demo Track", duration: "3:30", type: "track" }],
  identifiers: [],
  community: { have: 1, want: 2, rating: 4 },
  videos: [],
  details_fetched_at: "2026-10-01T00:00:00Z",
  synced_at: "2026-10-01T00:00:00Z",
  price_history: [],
  cover_palette: null,
};

function renderCard() {
  return render(
    <ReleaseCard
      item={{ release_id: 7001, title: "Demo Album", cover_image: null, thumb: null, formats: DEMO.formats }}
      onSelect={vi.fn()}
    />,
  );
}

function withArt(releaseId: number): ReleaseDetail {
  return {
    ...DEMO,
    release_id: releaseId,
    cover_image: `https://img.example/demo-front-${releaseId}.jpg`,
    back_cover_image: `https://img.example/demo-back-${releaseId}.jpg`,
    media_art: { labels: [`https://img.example/demo-label-${releaseId}.png`], discs: [], shells: [] },
    media_art_hidden: false,
  };
}

const artOf = (releaseId: number) => [
  `https://img.example/demo-back-${releaseId}.jpg`,
  `https://img.example/demo-label-${releaseId}.png`,
];

let warmed: string[] = [];
function recordWarmedImages() {
  warmed = [];
  vi.stubGlobal(
    "Image",
    class {
      referrerPolicy = "";
      decoding = "";
      set src(url: string) {
        warmed.push(url);
      }
    },
  );
}
const warmedArt = () => warmed.filter((url) => /demo-(back|label)-/.test(url));

const heroCover = () =>
  within(screen.getByTestId("release-hero-cover")).getByAltText("Demo Album");

function renderPage(releaseId: number, navReleaseIds?: number[]) {
  return render(
    <ReleaseDetailPage
      releaseId={releaseId}
      navReleaseIds={navReleaseIds}
      backLabel="Collection"
      folders={[{ folder_id: 1, name: "Uncategorized", count: 1 }]}
      fields={[]}
      retailers={[]}
      fxRates={{ USD: 1 }}
      discogsConfigured
      onBack={vi.fn()}
      onSelectRelease={vi.fn()}
      onChanged={vi.fn()}
    />,
  );
}

describe("release detail prefetch", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "connection");
  });

  it("prefetches a card's detail after a deliberate hover, and the opened record shows it without waiting", async () => {
    vi.useFakeTimers();
    const getRelease = vi.spyOn(api, "getRelease").mockResolvedValue(DEMO);
    const card = renderCard();
    const button = screen.getByRole("button", { name: "Demo Album" });

    fireEvent.pointerEnter(button);
    act(() => vi.advanceTimersByTime(60));
    fireEvent.pointerLeave(button);
    act(() => vi.advanceTimersByTime(200));
    expect(getRelease).not.toHaveBeenCalled();

    fireEvent.pointerEnter(button);
    await act(async () => {
      vi.advanceTimersByTime(120);
    });
    expect(getRelease).toHaveBeenCalledTimes(1);
    expect(cachedReleaseDetail(7001)).toEqual(DEMO);
    card.unmount();
    vi.useRealTimers();

    // The refresh made on open never answers, so anything detail-driven must come from the prefetch.
    getRelease.mockReturnValue(new Promise<ReleaseDetail>(() => {}));
    renderPage(7001);
    expect(screen.getByRole("button", { name: "Show back cover" })).toBeInTheDocument();
    expect(getRelease).toHaveBeenCalledTimes(2);
  });

  it("joins a prefetch that is still in flight instead of requesting the detail twice", async () => {
    let resolve!: (detail: ReleaseDetail) => void;
    const getRelease = vi
      .spyOn(api, "getRelease")
      .mockReturnValue(new Promise<ReleaseDetail>((r) => (resolve = r)));
    renderCard();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Demo Album" }));
    expect(getRelease).toHaveBeenCalledTimes(1);

    renderPage(7001);
    expect(screen.queryByRole("button", { name: "Show back cover" })).toBeNull();
    await act(async () => resolve(DEMO));
    expect(await screen.findByRole("button", { name: "Show back cover" })).toBeInTheDocument();
    expect(getRelease).toHaveBeenCalledTimes(1);
  });

  it("loads only the detail, not its images, when a card is pressed", async () => {
    recordWarmedImages();
    const getRelease = vi.spyOn(api, "getRelease").mockResolvedValue(withArt(7001));
    renderCard();
    await act(async () => {
      fireEvent.pointerDown(screen.getByRole("button", { name: "Demo Album" }));
    });
    expect(getRelease).toHaveBeenCalledTimes(1);
    expect(cachedReleaseDetail(7001)).toEqual(withArt(7001));
    expect(warmedArt()).toEqual([]);
  });

  it("warms the open record's images after its front cover loads, then its neighbours once idle", async () => {
    recordWarmedImages();
    const getRelease = vi
      .spyOn(api, "getRelease")
      .mockImplementation(async (id: number) => withArt(id));
    const requestedIds = () => getRelease.mock.calls.map(([id]) => id).sort();
    renderPage(7001, [7000, 7001, 7002]);
    expect(await screen.findByRole("button", { name: "Show back cover" })).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(warmedArt()).toEqual([]);
    expect(requestedIds()).toEqual([7001]);

    fireEvent.load(heroCover());
    expect(warmedArt()).toEqual(artOf(7001));
    expect(requestedIds()).toEqual([7001]);

    await waitFor(() => expect(requestedIds()).toEqual([7000, 7001, 7002]));
    await waitFor(() =>
      expect(warmedArt().sort()).toEqual([...artOf(7000), ...artOf(7001), ...artOf(7002)].sort()),
    );
  });

  it.each([{ saveData: true }, { effectiveType: "3g" }])(
    "skips image warming on a constrained connection (%o) but still prefetches neighbours",
    async (connection) => {
      Object.defineProperty(navigator, "connection", { value: connection, configurable: true });
      recordWarmedImages();
      const getRelease = vi
        .spyOn(api, "getRelease")
        .mockImplementation(async (id: number) => withArt(id));
      renderPage(7001, [7000, 7001, 7002]);
      expect(await screen.findByRole("button", { name: "Show back cover" })).toBeInTheDocument();

      // A cover that fails to load counts as settled.
      fireEvent.error(heroCover());
      await waitFor(() =>
        expect(getRelease.mock.calls.map(([id]) => id).sort()).toEqual([7000, 7001, 7002]),
      );
      await act(async () => {});
      expect(warmedArt()).toEqual([]);
    },
  );

  it("does not refetch a recently prefetched record or sandbox records", async () => {
    const getRelease = vi.spyOn(api, "getRelease").mockResolvedValue(DEMO);
    await loadReleaseDetail(7001);
    prefetchReleaseDetail(7001);
    prefetchReleaseDetail(-101);
    expect(getRelease).toHaveBeenCalledTimes(1);
  });
});
