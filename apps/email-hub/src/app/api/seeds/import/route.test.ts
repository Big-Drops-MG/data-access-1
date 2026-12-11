import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const importSeedAccountsJson = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/seeds/import-service", () => ({ importSeedAccountsJson }))

import { POST } from "./route"

function session(role: "viewer" | "operator" | "admin") {
  return {
    id: "019a0000-0000-7000-8000-000000000001",
    email: "staff@example.com",
    name: "Staff",
    image: null,
    role,
    jobTitle: "Web Developer",
    twoFactorEnabled: true,
  }
}

function multipartRequest(file?: File): Request {
  const form = new FormData()
  if (file) {
    form.set("file", file)
  }
  return new Request("http://localhost/api/seeds/import", {
    method: "POST",
    body: form,
  })
}

describe("POST /api/seeds/import", () => {
  beforeEach(() => {
    getSession.mockReset()
    importSeedAccountsJson.mockReset()
  })

  it("imports for an operator", async () => {
    getSession.mockResolvedValue(session("operator"))
    importSeedAccountsJson.mockResolvedValue({
      upserted: 1,
      addresses: ["seed@example.com"],
    })

    const file = new File(
      [
        JSON.stringify([
          {
            provider: "gmail",
            address: "seed@example.com",
            host: "imap.gmail.com",
            password: "app-password",
          },
        ]),
      ],
      "seeds.json",
      { type: "application/json" }
    )
    const response = await POST(multipartRequest(file))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      upserted: 1,
      addresses: ["seed@example.com"],
    })
    expect(importSeedAccountsJson).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({ encryptionKey: expect.any(String) })
    )
  })

  it("rejects a viewer", async () => {
    getSession.mockResolvedValue(session("viewer"))
    const file = new File(["[]"], "seeds.json", { type: "application/json" })
    const response = await POST(multipartRequest(file))
    expect(response.status).toBe(403)
    expect(importSeedAccountsJson).not.toHaveBeenCalled()
  })

  it("rejects missing file field", async () => {
    getSession.mockResolvedValue(session("operator"))
    const response = await POST(multipartRequest())
    expect(response.status).toBe(422)
    expect(importSeedAccountsJson).not.toHaveBeenCalled()
  })
})
