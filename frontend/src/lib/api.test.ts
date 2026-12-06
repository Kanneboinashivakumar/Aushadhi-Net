import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, qs } from "./api";

const respond = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("qs", () => {
  it("drops empty values and encodes the rest", () => {
    expect(qs({ a: "x y", b: "", c: null, d: undefined, e: 0, f: false })).toBe("?a=x+y&e=0&f=false");
    expect(qs({})).toBe("");
  });
});

describe("api", () => {
  it("sends JSON, credentials and the idempotency key", async () => {
    const fetchMock = respond(201, { ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await expect(api("/x", { method: "POST", body: { n: 1 }, idempotencyKey: "k-1" })).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/x");
    expect(init).toMatchObject({ method: "POST", credentials: "include", body: '{"n":1}' });
    expect(init.headers).toMatchObject({ "Content-Type": "application/json", "Idempotency-Key": "k-1" });
  });

  it("turns FastAPI validation errors into a readable message", async () => {
    vi.stubGlobal("fetch", respond(422, { detail: [{ msg: "quantity too large" }, { msg: "bad date" }] }));
    const err = await api("/x").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, message: "quantity too large; bad date" });
  });

  it("keeps structured constraint details for the UI", async () => {
    const detail = { message: "Transfer violates hard constraints", violations: ["DONOR_BELOW_SAFETY_FLOOR"] };
    vi.stubGlobal("fetch", respond(422, { detail }));
    await expect(api("/x")).rejects.toMatchObject({ message: detail.message, detail });
  });

  it("reports an unreachable backend as status 0", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api("/x")).rejects.toMatchObject({ status: 0 });
  });
});
