import { describe, expect, it, vi } from "vitest"

const loadSeedAccounts = vi.hoisted(() => vi.fn())
const parseSeedAccountsFile = vi.hoisted(() => vi.fn())

vi.mock("@workspace/shared", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    loadSeedAccounts,
    parseSeedAccountsFile,
  }
})

vi.mock("@workspace/db/client", () => ({
  getDb: () => ({}),
}))

import { importSeedAccountsJson } from "./import-service"

describe("importSeedAccountsJson", () => {
  it("rejects non-json filenames", async () => {
    const file = new File(["[]"], "seeds.csv", { type: "text/csv" })
    await expect(
      importSeedAccountsJson(file, { encryptionKey: "test-key" })
    ).rejects.toMatchObject({ status: 422 })
  })

  it("loads parsed accounts with encryption key", async () => {
    parseSeedAccountsFile.mockReturnValue([
      {
        provider: "gmail",
        address: "seed@example.com",
        host: "imap.gmail.com",
        password: "secret",
      },
    ])
    loadSeedAccounts.mockResolvedValue({
      upserted: 1,
      addresses: ["seed@example.com"],
    })

    const file = new File(["[]"], "seeds.json", {
      type: "application/json",
    })
    await expect(
      importSeedAccountsJson(file, {
        encryptionKey: "test-key",
        db: {} as never,
      })
    ).resolves.toEqual({
      upserted: 1,
      addresses: ["seed@example.com"],
    })
    expect(loadSeedAccounts).toHaveBeenCalledWith({}, expect.any(Array), {
      encryptionKey: "test-key",
    })
  })
})
