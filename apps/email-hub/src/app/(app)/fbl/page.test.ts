import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

globalThis.React = React

const requireRoleForPage = vi.hoisted(() => vi.fn())
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND")
  })
)
const getDb = vi.hoisted(() => vi.fn())

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string
    children: React.ReactNode
  }) => React.createElement("a", { href, ...rest }, children),
}))
vi.mock("@/lib/auth/require-role", () => ({ requireRoleForPage }))
vi.mock("next/navigation", () => ({ notFound }))
vi.mock("@workspace/db/client", () => ({ getDb }))

import FblPage from "@/app/(app)/fbl/page"
import FblMessageDetailPage from "@/app/(app)/fbl/[id]/page"

function mockListDb(input: {
  inbox: Array<{
    id: string
    receivedAt: Date
    fromAddr: string | null
    subject: string | null
  }>
  complaints: Array<{
    id: string
    messageId: string
    receivedAt: Date
    feedbackType: string | null
    reportedDomain: string | null
    dkimDomain: string | null
    ehId: string | null
    sourceIp: string | null
    suppressedAt: Date | null
  }>
}) {
  let selectCall = 0
  return {
    select: vi.fn(() => {
      selectCall += 1
      if (selectCall === 1) {
        return {
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn(() => ({
                limit: vi.fn().mockResolvedValue(input.inbox),
              })),
            })),
          })),
        }
      }
      return {
        from: vi.fn(() => ({
          innerJoin: vi.fn(() => ({
            orderBy: vi.fn(() => ({
              limit: vi.fn().mockResolvedValue(input.complaints),
            })),
          })),
        })),
      }
    }),
  }
}

describe("FBL pages", () => {
  beforeEach(() => {
    requireRoleForPage.mockReset()
    notFound.mockClear()
    getDb.mockReset()
    requireRoleForPage.mockResolvedValue({
      user: { id: "u1", role: "operator" },
    })
  })

  it.each(["dev", "prod"])(
    "shows the %s mailbox, ET timestamps and detail links",
    async (env) => {
      const id = "71f27496-15e9-45bc-bace-c242d7b72499"
      getDb.mockReturnValue(
        mockListDb({
          inbox: [
            {
              id,
              receivedAt: new Date("2026-12-18T15:30:00.000Z"),
              fromAddr: "Yahoo Sender Hub <noreply@yahooinc.com>",
              subject: "Confirm CFL enrollment",
            },
          ],
          complaints: [],
        })
      )

      vi.stubEnv("EMAILHUB_ENV", env)
      const element = await FblPage({
        searchParams: Promise.resolve({}),
      }).finally(() => vi.unstubAllEnvs())
      const html = renderToStaticMarkup(element)

      expect(html).toContain("FBL Inbox")
      expect(html).toContain(
        env === "dev"
          ? "complaint-dev@fbl.dataaccess1.net"
          : "complaint@fbl.dataaccess1.net"
      )
      expect(html).toContain("Confirm CFL enrollment")
      expect(html).toContain("noreply@yahooinc.com")
      expect(html).toContain(`href="/fbl/${id}"`)
      expect(html).toContain("EST")
    }
  )

  it("renders /fbl Complaints tab with parsed ARF complaint fields", async () => {
    getDb.mockReturnValue(
      mockListDb({
        inbox: [],
        complaints: [
          {
            id: "c1",
            messageId: "m1",
            receivedAt: new Date("2026-12-18T15:30:00.000Z"),
            feedbackType: "abuse",
            reportedDomain: "e.quotifii.com",
            dkimDomain: "e.quotifii.com",
            ehId: "test-send-123",
            sourceIp: "192.0.2.1",
            suppressedAt: null,
          },
        ],
      })
    )

    const element = await FblPage({
      searchParams: Promise.resolve({ tab: "complaints" }),
    })
    const html = renderToStaticMarkup(element)

    expect(html).toContain("test-send-123")
    expect(html).toContain("e.quotifii.com")
    expect(html).toContain("192.0.2.1")
    expect(html).toContain("Not matched")
  })

  it("renders /fbl/[id] inside a sandboxed iframe without scripts or same-origin", async () => {
    const id = "71f27496-15e9-45bc-bace-c242d7b72499"
    getDb.mockReturnValue({
      query: {
        fblMessages: {
          findFirst: vi.fn().mockResolvedValue({
            id,
            receivedAt: new Date("2026-12-18T15:30:00.000Z"),
            kind: "inbox",
            fromAddr: "Yahoo Sender Hub <noreply@yahooinc.com>",
            subject: "Confirm CFL enrollment",
            html: '<p><a href="https://senders.yahooinc.com/verify">Verify</a></p>',
            text: "Verify",
            raw: "",
            error: null,
          }),
        },
      },
    })

    const element = await FblMessageDetailPage({
      params: Promise.resolve({ id }),
    })
    const html = renderToStaticMarkup(element)

    expect(html).toContain(
      'sandbox="allow-popups allow-popups-to-escape-sandbox"'
    )
    expect(html).not.toContain("allow-scripts")
    expect(html).not.toContain("allow-same-origin")
    expect(html).toContain("senders.yahooinc.com/verify")
    expect(html).toContain("target=&quot;_blank&quot;")
  })

  it("returns 404 for invalid UUID on /fbl/[id] without querying the DB", async () => {
    await expect(
      FblMessageDetailPage({ params: Promise.resolve({ id: "not-a-uuid" }) })
    ).rejects.toThrow("NEXT_NOT_FOUND")
    expect(notFound).toHaveBeenCalledTimes(1)
    expect(getDb).not.toHaveBeenCalled()
  })

  it("renders ForbiddenPage when role is insufficient", async () => {
    requireRoleForPage.mockResolvedValue({ forbidden: true })
    const element = await FblPage({ searchParams: Promise.resolve({}) })
    const html = renderToStaticMarkup(element)

    expect(html).toContain('data-testid="forbidden-page"')
    expect(getDb).not.toHaveBeenCalled()
  })
})
