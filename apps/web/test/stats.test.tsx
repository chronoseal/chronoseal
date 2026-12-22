import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatsView } from "@/app/(site)/stats/StatsView";

function renderStats() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <StatsView />
    </QueryClientProvider>,
  );
}

describe("stats page without the API", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows loading, not an empty chart, while figures are on their way", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderStats();
    expect(screen.getByRole("status", { name: "Loading activity" })).toBeTruthy();
    expect(screen.queryByText("Nothing yet in this range")).toBeNull();
  });

  it("says the figures couldn't load when the API fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "UPSTREAM", message: "down" } }), { status: 502 })));
    renderStats();
    await waitFor(() => expect(screen.getByText("Activity unavailable")).toBeTruthy());
    expect(screen.getByText("Totals unavailable")).toBeTruthy();
    expect(screen.queryByText("Nothing yet in this range")).toBeNull();
  });
});
