import { describe, expect, it } from "vitest"

import {
  buildOfferUnsubscribeUrl,
  buildUnsubscribeUrl,
  signOfferUnsubscribeToken,
  signUnsubscribeToken,
  UNSUBSCRIBE_TOKEN_MAX_AGE_MS,
  verifyUnsubscribeToken,
} from "./unsubscribe-token.js"

const MESSAGE_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d44"
const SECRET = "test-unsubscribe-secret"
const PREVIOUS = "previous-unsubscribe-secret"
const NOW = new Date("2026-11-05T12:00:00.000Z")

describe("unsubscribe tokens", () => {
  it("signs a message id and verifies that token", () => {
    const token = signUnsubscribeToken(SECRET, MESSAGE_ID, { now: NOW })
    expect(token.startsWith(`v1.${MESSAGE_ID}.`)).toBe(true)
    expect(token.split(".")).toHaveLength(4)
    expect(verifyUnsubscribeToken(SECRET, token, { now: NOW })).toEqual({
      status: "valid",
      messageId: MESSAGE_ID,
      issuedAt: NOW,
    })
  })

  it("accepts the previous secret during rotation", () => {
    const token = signUnsubscribeToken(PREVIOUS, MESSAGE_ID, { now: NOW })
    expect(
      verifyUnsubscribeToken([SECRET, PREVIOUS], token, { now: NOW })
    ).toMatchObject({ status: "valid", messageId: MESSAGE_ID })
  })

  it("rejects a token signed with a different secret or a changed message", () => {
    const token = signUnsubscribeToken(SECRET, MESSAGE_ID, { now: NOW })
    expect(verifyUnsubscribeToken("other-secret", token, { now: NOW })).toEqual(
      { status: "invalid" }
    )
    const [version, , iat, mac] = token.split(".")
    expect(
      verifyUnsubscribeToken(
        SECRET,
        `${version}.0192f6c0-7a3e-7c1e-8d2b-3f6a5b8c1d44.${iat}.${mac}`,
        { now: NOW }
      )
    ).toEqual({ status: "invalid" })
  })

  it("marks tokens older than 180 days as expired", () => {
    const issued = new Date(
      NOW.getTime() - UNSUBSCRIBE_TOKEN_MAX_AGE_MS - 60_000
    )
    const token = signUnsubscribeToken(SECRET, MESSAGE_ID, { now: issued })
    expect(verifyUnsubscribeToken(SECRET, token, { now: NOW })).toEqual({
      status: "expired",
      messageId: MESSAGE_ID,
      issuedAt: new Date(Math.floor(issued.getTime() / 1000) * 1000),
    })
  })

  it("builds page and one-click URLs and refuses a missing origin or secret", () => {
    const url = buildUnsubscribeUrl({
      origin: "http://127.0.0.1:3000/",
      secret: SECRET,
      messageId: MESSAGE_ID,
      now: NOW,
    })
    expect(url.startsWith("http://127.0.0.1:3000/unsubscribe/v1.")).toBe(true)
    const token = url.slice("http://127.0.0.1:3000/unsubscribe/".length)
    expect(verifyUnsubscribeToken(SECRET, token, { now: NOW }).status).toBe(
      "valid"
    )

    const oneClick = buildUnsubscribeUrl({
      origin: "http://127.0.0.1:3000",
      secret: SECRET,
      messageId: MESSAGE_ID,
      path: "api/u",
      now: NOW,
    })
    expect(oneClick.startsWith("http://127.0.0.1:3000/api/u/v1.")).toBe(true)

    expect(() =>
      buildUnsubscribeUrl({
        origin: undefined,
        secret: SECRET,
        messageId: MESSAGE_ID,
      })
    ).toThrow(/Hub unsubscribe origin or secret is not configured/)
    expect(() =>
      buildUnsubscribeUrl({
        origin: "http://127.0.0.1:3000",
        secret: " ",
        messageId: MESSAGE_ID,
      })
    ).toThrow(/Hub unsubscribe origin or secret is not configured/)
    expect(() =>
      buildUnsubscribeUrl({
        origin: "not-a-url",
        secret: SECRET,
        messageId: MESSAGE_ID,
      })
    ).toThrow(/Hub unsubscribe origin must be an http\(s\) URL/)
    expect(() =>
      buildUnsubscribeUrl({
        origin: "ftp://example.com",
        secret: SECRET,
        messageId: MESSAGE_ID,
      })
    ).toThrow(/Hub unsubscribe origin must be an http\(s\) URL/)
  })

  it("rejects empty secrets, future tokens, and invalid message ids", () => {
    const token = signUnsubscribeToken(SECRET, MESSAGE_ID, { now: NOW })
    expect(
      verifyUnsubscribeToken(["", "  ", null], token, { now: NOW })
    ).toEqual({ status: "invalid" })
    expect(
      verifyUnsubscribeToken([SECRET, SECRET, ""], token, { now: NOW }).status
    ).toBe("valid")

    const future = new Date(NOW.getTime() + 120_000)
    const futureToken = signUnsubscribeToken(SECRET, MESSAGE_ID, {
      now: future,
    })
    expect(
      verifyUnsubscribeToken(SECRET, futureToken, { now: NOW })
    ).toMatchObject({ status: "expired", messageId: MESSAGE_ID })

    expect(() => signUnsubscribeToken(SECRET, "not-a-uuid")).toThrow(
      /Invalid message id for unsubscribe token/
    )
    expect(verifyUnsubscribeToken(SECRET, "v2.bad.token.mac")).toEqual({
      status: "invalid",
    })
    expect(verifyUnsubscribeToken(SECRET, "v1.not-uuid.1.mac")).toEqual({
      status: "invalid",
    })
    expect(verifyUnsubscribeToken(SECRET, `v1.${MESSAGE_ID}.0.mac`)).toEqual({
      status: "invalid",
    })
  })

  it("signs, verifies, expires, and rejects tampered v2 offer-scoped tokens", () => {
    const recipientId = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d11"
    const offerId = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d22"
    const sendId = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d33"

    const token = signOfferUnsubscribeToken(
      SECRET,
      { recipientId, offerId, sendId },
      { now: NOW }
    )
    expect(verifyUnsubscribeToken(SECRET, token, { now: NOW })).toEqual({
      status: "valid",
      version: "v2",
      recipientId,
      offerId,
      sendId,
      issuedAt: NOW,
    })

    const tampered = `${token.slice(0, -2)}AA`
    expect(verifyUnsubscribeToken(SECRET, tampered, { now: NOW })).toEqual({
      status: "invalid",
    })

    const expiredIssued = new Date(
      NOW.getTime() - UNSUBSCRIBE_TOKEN_MAX_AGE_MS - 1_000
    )
    const expiredToken = signOfferUnsubscribeToken(
      SECRET,
      { recipientId, offerId, sendId: null },
      { now: expiredIssued }
    )
    expect(verifyUnsubscribeToken(SECRET, expiredToken, { now: NOW })).toEqual({
      status: "expired",
      version: "v2",
      recipientId,
      offerId,
      sendId: null,
      issuedAt: expiredIssued,
    })

    const url = buildOfferUnsubscribeUrl({
      origin: "https://hub.example.com/",
      secret: SECRET,
      recipientId,
      offerId,
      sendId,
      path: "api/u",
      now: NOW,
    })
    expect(url).toMatch(/^https:\/\/hub\.example\.com\/api\/u\/v2\./)

    const pageUrl = buildOfferUnsubscribeUrl({
      origin: "https://hub.example.com",
      secret: SECRET,
      recipientId,
      offerId,
      now: NOW,
    })
    expect(pageUrl).toMatch(/^https:\/\/hub\.example\.com\/unsubscribe\/v2\./)

    expect(() =>
      buildOfferUnsubscribeUrl({
        origin: "",
        secret: SECRET,
        recipientId,
        offerId,
      })
    ).toThrow(/Hub unsubscribe origin or secret is not configured/)
    expect(() =>
      buildOfferUnsubscribeUrl({
        origin: "ftp://hub.example.com",
        secret: SECRET,
        recipientId,
        offerId,
      })
    ).toThrow(/Hub unsubscribe origin must be an http\(s\) URL/)
    expect(() =>
      signOfferUnsubscribeToken(SECRET, {
        recipientId: "bad",
        offerId,
      })
    ).toThrow(/Invalid recipient id/)
    expect(() =>
      signOfferUnsubscribeToken(SECRET, {
        recipientId,
        offerId: "bad",
      })
    ).toThrow(/Invalid offer id/)
    expect(() =>
      signOfferUnsubscribeToken(SECRET, {
        recipientId,
        offerId,
        sendId: "bad",
      })
    ).toThrow(/Invalid send id/)
    expect(
      verifyUnsubscribeToken(SECRET, `v2.${recipientId}.${offerId}.-.0.mac`)
    ).toEqual({ status: "invalid" })
    expect(
      verifyUnsubscribeToken(
        SECRET,
        `v2.${recipientId}.${offerId}.bad-send.1700000000.mac`
      )
    ).toEqual({ status: "invalid" })
    expect(
      verifyUnsubscribeToken(
        SECRET,
        `v2.bad-recipient.${offerId}.-.1700000000.mac`
      )
    ).toEqual({ status: "invalid" })
    expect(
      verifyUnsubscribeToken(
        SECRET,
        `v2.${recipientId}.bad-offer.-.1700000000.mac`
      )
    ).toEqual({ status: "invalid" })
  })
})
