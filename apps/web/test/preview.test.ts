import { afterEach, describe, expect, it, vi } from "vitest";

/** Loads the /v1 route with NEXT_PUBLIC_PREVIEW set or not, since env is read when the module loads. */
async function route(preview: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_PREVIEW", preview ? "1" : "");
  return (await import("@/app/v1/[...path]/route")).GET;
}

const get = (GET: (req: Request) => Response, path: string) => GET(new Request(`https://preview.example${path}`));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("hosted preview API", () => {
  it("answers 404 when the site is not a preview", async () => {
    const GET = await route(false);
    const res = get(GET, "/v1/config");
    expect(res.status).toBe(404);
  });

  it("serves the sample data in a preview", async () => {
    const GET = await route(true);
    const config = get(GET, "/v1/config");
    expect(config.status).toBe(200);
    expect(((await config.json()) as { chainId: number }).chainId).toBe(4663);
    const channels = (await get(GET, "/v1/channels?sort=revenue").json()) as { data: unknown[] };
    expect(channels.data.length).toBeGreaterThan(0);
  });

  it("ends the live stream and refuses wallet sessions in a preview", async () => {
    const GET = await route(true);
    expect(get(GET, "/v1/stream/public").status).toBe(204);
    expect(get(GET, "/v1/me").status).toBe(401);
  });

  it("switches wallet actions off in a preview", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_PREVIEW", "1");
    const { env, PREVIEW_WALLET_TEXT } = await import("@/lib/env");
    expect(env.preview).toBe(true);
    expect(PREVIEW_WALLET_TEXT).toMatch(/switched off/);
  });
});
