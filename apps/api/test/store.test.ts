import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiskStore } from "../src/lib/store.js";

describe("DiskStore", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "store-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes files under the folder and returns their public address", async () => {
    const store = new DiskStore(dir, "https://example.org/assets/");
    await store.put("metadata/abc.json", '{"a":1}', "application/json");
    expect(await readFile(join(dir, "metadata", "abc.json"), "utf8")).toBe('{"a":1}');
    expect(store.publicUrl("metadata/abc.json")).toBe("https://example.org/assets/metadata/abc.json");
  });

  it("replaces a file whole and leaves no temporary files behind", async () => {
    const store = new DiskStore(dir, "https://example.org/assets");
    await store.put("exports/x.csv", "one\n", "text/csv");
    await store.put("exports/x.csv", Buffer.from("two\n"), "text/csv");
    expect(await readFile(join(dir, "exports", "x.csv"), "utf8")).toBe("two\n");
    expect(await readdir(join(dir, "exports"))).toEqual(["x.csv"]);
  });

  it("refuses keys that leave the folder", async () => {
    const store = new DiskStore(dir, "https://example.org/assets");
    for (const key of ["../x.json", "a/../../x.json", "/etc/x", ".hidden", ""]) {
      await expect(store.put(key, "x", "text/plain")).rejects.toThrow("invalid object key");
    }
    expect(() => store.publicUrl("../x")).toThrow("invalid object key");
  });
});
