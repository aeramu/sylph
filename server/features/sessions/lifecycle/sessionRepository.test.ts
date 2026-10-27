import { describe, expect, it, vi } from "vitest";

const list = vi.fn(() => [{ id: "indexed-session", name: "Saved title" }]);
vi.mock("./sessionSummaryRepository.ts", () => ({ getSessionSummaryRepository: () => ({ list }) }));
const { collectSessionSummaries } = await import("./sessionRepository.ts");

describe("collectSessionSummaries", () => {
  it("lists only Sylph metadata, without directory discovery or history readers", () => {
    const result = collectSessionSummaries();
    expect([...result.values()]).toEqual([{ id: "indexed-session", name: "Saved title" }]);
    expect(list).toHaveBeenCalledOnce();
  });
});
