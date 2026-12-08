import { afterEach, describe, expect, it, vi } from "vitest"

import {
  mapEverflowOfferPayload,
  normalizeOptizmoMailerAccessKey,
  fetchEverflowOfferById,
} from "./everflow-client.js"

describe("normalizeOptizmoMailerAccessKey", () => {
  it("extracts the path segment from affiliate access URLs", () => {
    expect(
      normalizeOptizmoMailerAccessKey(
        "https://www.affiliateaccesskey.com/m-tqcj-w38-abc"
      )
    ).toBe("m-tqcj-w38-abc")
  })

  it("keeps raw keys unchanged", () => {
    expect(normalizeOptizmoMailerAccessKey("plain-key")).toBe("plain-key")
  })
})

describe("mapEverflowOfferPayload", () => {
  it("maps verified Everflow field names for offer 2049 shape", () => {
    const mapped = mapEverflowOfferPayload({
      network_offer_id: 2049,
      name: "Quotifii",
      offer_status: "active",
      tracking_url: "https://track.example/x/",
      impression_tracking_url: "",
      redirect_tracking_url: "https://track.example/r/",
      relationship: {
        email: {
          subject_lines: "Subject A\n\nSubject B\n",
          from_lines: "From A\nFrom B",
        },
        email_optout: {
          suppression_file_link: "",
          unsub_link: "",
        },
        integrations: {
          optizmo: {
            mailer_access_key:
              "https://www.affiliateaccesskey.com/m-tqcj-w38-abc",
            optout_link: "https://unsub.example/o",
          },
        },
        creatives: {
          entries: [
            {
              network_offer_creative_id: 1,
              name: "CR1",
              creative_type: "html",
              creative_status: "active",
              resource_url: "",
              html_code: "<html></html>",
            },
          ],
        },
        urls: {
          entries: [
            {
              network_offer_url_id: 10,
              name: "Default",
              preview_url: "",
            },
          ],
        },
      },
    })

    expect(mapped).toEqual({
      network_offer_id: 2049,
      name: "Quotifii",
      offer_status: "active",
      tracking_url: "https://track.example/x/",
      impression_tracking_url: null,
      redirect_tracking_url: "https://track.example/r/",
      subject_lines: ["Subject A", "Subject B"],
      from_lines: ["From A", "From B"],
      creatives: [
        {
          network_offer_creative_id: 1,
          name: "CR1",
          creative_type: "html",
          creative_status: "active",
          resource_url: "",
        },
      ],
      urls: [
        {
          network_offer_url_id: 10,
          name: "Default",
          preview_url: "",
        },
      ],
      unsubscribe_url: "https://unsub.example/o",
      suppression_file_url: null,
      optizmo_mailer_access_key: "m-tqcj-w38-abc",
    })
  })

  it("falls back to email_optout unsub_link and skips invalid entries", () => {
    const mapped = mapEverflowOfferPayload({
      network_offer_id: "2050",
      name: "Fallback",
      relationship: {
        email_optout: {
          suppression_file_link: "https://suppress.example/f",
          unsub_link: "https://unsub.example/fallback",
        },
        creatives: {
          entries: [{ name: "no-id" }, null, "bad"],
        },
        urls: {
          entries: [{ name: "no-id" }, null],
        },
      },
    })
    expect(mapped.unsubscribe_url).toBe("https://unsub.example/fallback")
    expect(mapped.suppression_file_url).toBe("https://suppress.example/f")
    expect(mapped.offer_status).toBe("inactive")
    expect(mapped.creatives).toEqual([])
    expect(mapped.urls).toEqual([])
    expect(mapped.optizmo_mailer_access_key).toBeNull()
  })

  it("rejects payloads missing required fields", () => {
    expect(() =>
      mapEverflowOfferPayload({ network_offer_id: 1, name: "" })
    ).toThrow(
      expect.objectContaining({
        code: "unavailable",
      })
    )
  })
})

describe("fetchEverflowOfferById", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("calls the affiliate offer endpoint with the API key header", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        network_offer_id: 2049,
        name: "Quotifii",
        offer_status: "active",
        tracking_url: "https://track.example/x/",
        relationship: {},
      })
    )

    const result = await fetchEverflowOfferById(2049, {
      apiKey: "test-key",
      baseUrl: "https://api.eflow.team/v1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.eflow.team/v1/affiliates/offers/2049",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        headers: expect.objectContaining({
          "X-Eflow-API-Key": "test-key",
        }),
      })
    )
    expect(result.network_offer_id).toBe(2049)
  })

  it("maps 404 to not_found", async () => {
    await expect(
      fetchEverflowOfferById(1, {
        apiKey: "test-key",
        fetchImpl: vi.fn(async () => new Response(null, { status: 404 })),
      })
    ).rejects.toMatchObject({ code: "not_found" })
  })

  it("maps non-ok responses to unavailable", async () => {
    await expect(
      fetchEverflowOfferById(1, {
        apiKey: "test-key",
        fetchImpl: vi.fn(async () => new Response(null, { status: 503 })),
      })
    ).rejects.toMatchObject({
      code: "unavailable",
      details: [
        expect.objectContaining({
          message: "Everflow request failed (503)",
        }),
      ],
    })
  })

  it("maps AbortError to timeout unavailable", async () => {
    await expect(
      fetchEverflowOfferById(1, {
        apiKey: "test-key",
        fetchImpl: vi.fn(async () => {
          const error = new Error("aborted")
          error.name = "AbortError"
          throw error
        }),
      })
    ).rejects.toMatchObject({
      code: "unavailable",
      details: [
        expect.objectContaining({
          message: "Everflow request timed out",
        }),
      ],
    })
  })

  it("maps generic fetch failures with cause detail", async () => {
    await expect(
      fetchEverflowOfferById(1, {
        apiKey: "test-key",
        fetchImpl: vi.fn(async () => {
          throw Object.assign(new Error("socket hung"), {
            cause: { code: "ECONNRESET", message: "reset" },
          })
        }),
      })
    ).rejects.toMatchObject({
      code: "unavailable",
      details: [
        expect.objectContaining({
          message: expect.stringContaining("Everflow request failed"),
        }),
      ],
    })
  })

  it("maps unknown thrown values to generic failure", async () => {
    await expect(
      fetchEverflowOfferById(1, {
        apiKey: "test-key",
        fetchImpl: vi.fn(async () => {
          throw "boom"
        }),
      })
    ).rejects.toMatchObject({
      code: "unavailable",
      details: [
        expect.objectContaining({
          message: "Everflow request failed",
        }),
      ],
    })
  })

  it("maps failures that only include a cause message", async () => {
    await expect(
      fetchEverflowOfferById(1, {
        apiKey: "test-key",
        fetchImpl: vi.fn(async () => {
          throw Object.assign(new Error("request failed"), {
            cause: { message: "ENETUNREACH" },
          })
        }),
      })
    ).rejects.toMatchObject({
      code: "unavailable",
      details: [
        expect.objectContaining({
          message: expect.stringContaining("ENETUNREACH"),
        }),
      ],
    })
  })

  it("maps object failures without a useful message to the generic text", async () => {
    await expect(
      fetchEverflowOfferById(1, {
        apiKey: "test-key",
        fetchImpl: vi.fn(async () => {
          throw { cause: { code: 123 } }
        }),
      })
    ).rejects.toMatchObject({
      code: "unavailable",
      details: [
        expect.objectContaining({
          message: "Everflow request failed",
        }),
      ],
    })
  })

  it("requires EVERFLOW_API_KEY", async () => {
    vi.stubEnv("EVERFLOW_API_KEY", "")
    await expect(fetchEverflowOfferById(1, {})).rejects.toMatchObject({
      code: "unavailable",
      details: [
        expect.objectContaining({
          message: "EVERFLOW_API_KEY is not configured",
        }),
      ],
    })
  })

  it("treats empty EVERFLOW_API_BASE_URL as unset", async () => {
    vi.stubEnv("EVERFLOW_API_BASE_URL", "")
    const fetchImpl = vi.fn(async () =>
      Response.json({
        network_offer_id: 2049,
        name: "Quotifii",
        offer_status: "active",
        relationship: {},
      })
    )

    await fetchEverflowOfferById(2049, {
      apiKey: "test-key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.eflow.team/v1/affiliates/offers/2049",
      expect.objectContaining({ method: "GET" })
    )
  })
})
