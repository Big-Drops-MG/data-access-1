import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const send = vi.hoisted(() => vi.fn(async () => ({})))
const lastS3ClientConfig = vi.hoisted(() => ({ value: null as unknown }))

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send = send
    constructor(config: unknown) {
      lastS3ClientConfig.value = config
    }
  },
  PutObjectCommand: class {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  },
  GetObjectCommand: class {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  },
  DeleteObjectCommand: class {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  },
}))

import { getTemplateAssetStorage, isTemplateAssetS3Configured } from "./storage"

describe("template asset storage", () => {
  const previous = { ...process.env }
  let root = ""

  beforeEach(async () => {
    send.mockClear()
    root = await mkdtemp(join(tmpdir(), "template-assets-"))
    process.env = {
      ...previous,
      TEMPLATE_ASSETS_DIR: root,
      BETTER_AUTH_URL: "http://localhost:3000",
    }
    delete process.env.TEMPLATE_ASSETS_S3_BUCKET
    delete process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL
    delete process.env.TEMPLATE_ASSETS_S3_REGION
    delete process.env.TEMPLATE_ASSETS_S3_ENDPOINT
    delete process.env.TEMPLATE_ASSETS_S3_ACCESS_KEY_ID
    delete process.env.TEMPLATE_ASSETS_S3_SECRET_ACCESS_KEY
    delete process.env.S3_ENDPOINT
    delete process.env.S3_REGION
    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY
    delete process.env.AWS_ACCESS_KEY_ID
    delete process.env.AWS_SECRET_ACCESS_KEY
    lastS3ClientConfig.value = null
  })

  afterEach(async () => {
    process.env = { ...previous }
    await rm(root, { recursive: true, force: true })
  })

  it("reports whether S3 is configured", () => {
    expect(isTemplateAssetS3Configured()).toBe(false)
    process.env.TEMPLATE_ASSETS_S3_BUCKET = "assets-bucket"
    expect(isTemplateAssetS3Configured()).toBe(true)
  })

  it("stores and deletes files locally", async () => {
    const storage = getTemplateAssetStorage()
    const key = "templates/library/demo.png"
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47])

    const stored = await storage.put({
      key,
      body,
      contentType: "image/png",
    })

    expect(stored.key).toBe(key)
    expect(stored.publicUrl).toContain(
      `/api/templates/assets/file/${encodeURIComponent(key)}`
    )
    expect(await readFile(join(root, key))).toEqual(body)

    const stream = await storage.openStream(key)
    expect(stream).toBeInstanceOf(Readable)
    const chunks: Buffer[] = []
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    expect(Buffer.concat(chunks)).toEqual(body)

    await storage.delete(key)
    await storage.delete(key)
  })

  it("fails when a local file is missing", async () => {
    const storage = getTemplateAssetStorage()
    await expect(storage.openStream("missing.png")).rejects.toMatchObject({
      code: "not_found",
    })
  })

  it("uploads, streams, and deletes through S3 when a bucket is configured", async () => {
    process.env.TEMPLATE_ASSETS_S3_BUCKET = "assets-bucket"
    process.env.TEMPLATE_ASSETS_S3_REGION = "us-west-2"
    process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL = "https://cdn.example/"
    process.env.AWS_ACCESS_KEY_ID = "AKIATEST"
    process.env.AWS_SECRET_ACCESS_KEY = "secret"

    const storage = getTemplateAssetStorage()
    let sendCalls = 0
    send.mockImplementation(async () => {
      sendCalls += 1
      // put (1), get (2), delete (3)
      if (sendCalls === 2) {
        return {
          Body: {
            transformToByteArray: async () =>
              new Uint8Array(Buffer.from("from-s3")),
          },
        }
      }
      return {}
    })

    const stored = await storage.put({
      key: "templates/library/a.png",
      body: Buffer.from("png"),
      contentType: "image/png",
    })

    expect(stored.publicUrl).toBe("https://cdn.example/templates/library/a.png")
    expect(send).toHaveBeenCalled()

    const stream = await storage.openStream("templates/library/a.png")
    const chunks: Buffer[] = []
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    expect(Buffer.concat(chunks).toString("utf8")).toBe("from-s3")

    await storage.delete("templates/library/a.png")
    expect(sendCalls).toBe(3)
  })

  it("builds the default S3 URL and requires credentials", async () => {
    process.env.TEMPLATE_ASSETS_S3_BUCKET = "assets-bucket"
    process.env.TEMPLATE_ASSETS_S3_REGION = "eu-west-1"
    process.env.AWS_ACCESS_KEY_ID = "AKIATEST"
    process.env.AWS_SECRET_ACCESS_KEY = "secret"
    delete process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL

    const storage = getTemplateAssetStorage()
    const stored = await storage.put({
      key: "templates/library/a.png",
      body: Buffer.from("png"),
      contentType: "image/png",
    })
    expect(stored.publicUrl).toBe(
      "https://assets-bucket.s3.eu-west-1.amazonaws.com/templates/library/a.png"
    )

    delete process.env.AWS_ACCESS_KEY_ID
    delete process.env.AWS_SECRET_ACCESS_KEY
    expect(() => getTemplateAssetStorage()).toThrow(
      expect.objectContaining({ code: "unavailable" })
    )
  })

  it("uses a custom endpoint with path-style URLs and object-storage keys", async () => {
    process.env.TEMPLATE_ASSETS_S3_BUCKET = "emailhub-backups"
    process.env.TEMPLATE_ASSETS_S3_REGION = "nbg1"
    process.env.TEMPLATE_ASSETS_S3_ENDPOINT =
      "https://nbg1.your-objectstorage.com"
    process.env.S3_ACCESS_KEY_ID = "hetzner-key"
    process.env.S3_SECRET_ACCESS_KEY = "hetzner-secret"
    delete process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL
    delete process.env.AWS_ACCESS_KEY_ID
    delete process.env.AWS_SECRET_ACCESS_KEY

    const storage = getTemplateAssetStorage()
    const stored = await storage.put({
      key: "templates/library/a.png",
      body: Buffer.from("png"),
      contentType: "image/png",
    })

    expect(lastS3ClientConfig.value).toEqual(
      expect.objectContaining({
        region: "nbg1",
        endpoint: "https://nbg1.your-objectstorage.com",
        forcePathStyle: true,
        credentials: {
          accessKeyId: "hetzner-key",
          secretAccessKey: "hetzner-secret",
        },
      })
    )
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          ACL: "public-read",
          Bucket: "emailhub-backups",
          Key: "templates/library/a.png",
        }),
      })
    )
    expect(stored.publicUrl).toBe(
      "https://nbg1.your-objectstorage.com/emailhub-backups/templates/library/a.png"
    )
  })
})
