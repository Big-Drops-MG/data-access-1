import { createReadStream, existsSync } from "node:fs"
import { mkdir, unlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Readable } from "node:stream"

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { AppError, isAppError } from "@workspace/shared"

type PutAssetInput = {
  key: string
  body: Buffer
  contentType: string
}

type PutAssetResult = {
  key: string
  publicUrl: string
}

export type TemplateAssetStorage = {
  put: (input: PutAssetInput) => Promise<PutAssetResult>
  delete: (key: string) => Promise<void>
  /** Bytes for `/api/templates/assets/file/:key` (local disk or S3 GetObject). */
  openStream: (key: string) => Promise<Readable>
}

function firstEnv(...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = process.env[key]?.trim()
    if (value) {
      return value
    }
  }
  return undefined
}

function requireObjectStorageCredentials(): {
  accessKeyId: string
  secretAccessKey: string
} {
  const accessKeyId = firstEnv(
    "TEMPLATE_ASSETS_S3_ACCESS_KEY_ID",
    "S3_ACCESS_KEY_ID",
    "AWS_ACCESS_KEY_ID"
  )
  const secretAccessKey = firstEnv(
    "TEMPLATE_ASSETS_S3_SECRET_ACCESS_KEY",
    "S3_SECRET_ACCESS_KEY",
    "AWS_SECRET_ACCESS_KEY"
  )
  if (!accessKeyId || !secretAccessKey) {
    throw AppError.unavailable([
      {
        path: "TEMPLATE_ASSETS_S3_ACCESS_KEY_ID",
        message:
          "Object storage credentials are required for template asset uploads",
      },
    ])
  }
  return { accessKeyId, secretAccessKey }
}

function publicUrlForS3Key(
  key: string,
  bucket: string,
  region: string,
  endpoint?: string
): string {
  const base = process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL?.trim()
  if (base) {
    return `${base.replace(/\/$/, "")}/${key}`
  }
  if (endpoint) {
    return `${endpoint.replace(/\/$/, "")}/${bucket}/${key}`
  }
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`
}

function createS3Storage(bucket: string): TemplateAssetStorage {
  const region =
    firstEnv("TEMPLATE_ASSETS_S3_REGION", "S3_REGION", "SES_REGION") ||
    "us-east-1"
  const endpoint = firstEnv("TEMPLATE_ASSETS_S3_ENDPOINT", "S3_ENDPOINT")
  const credentials = requireObjectStorageCredentials()
  const client = new S3Client({
    region,
    credentials,
    ...(endpoint
      ? {
          endpoint,
          forcePathStyle: true,
        }
      : {}),
  })

  return {
    async put({ key, body, contentType }) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: "public, max-age=31536000, immutable",
          ...(endpoint ? { ACL: "public-read" } : {}),
        })
      )
      return {
        key,
        publicUrl: publicUrlForS3Key(key, bucket, region, endpoint),
      }
    },
    async delete(key) {
      await client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: key,
        })
      )
    },
    async openStream(key) {
      try {
        const result = await client.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: key,
          })
        )
        const body = result.Body as
          | Readable
          | {
              transformToByteArray?: () => Promise<Uint8Array>
              pipe?: unknown
            }
          | undefined
        if (!body) {
          throw AppError.notFound([
            { path: "key", message: "Asset file not found" },
          ])
        }
        if (body instanceof Readable || typeof body.pipe === "function") {
          return body as Readable
        }
        if (typeof body.transformToByteArray === "function") {
          const bytes = await body.transformToByteArray()
          return Readable.from([Buffer.from(bytes)])
        }
        throw AppError.notFound([
          { path: "key", message: "Asset file not found" },
        ])
      } catch (error) {
        if (isAppError(error)) {
          throw error
        }
        throw AppError.notFound([
          {
            path: "key",
            message:
              error instanceof Error && error.message.trim() !== ""
                ? error.message
                : "Asset file not found",
          },
        ])
      }
    },
  }
}

function assetsDir(): string {
  return (
    process.env.TEMPLATE_ASSETS_DIR?.trim() ||
    join(process.cwd(), ".data", "template-assets")
  )
}

function createLocalStorage(): TemplateAssetStorage {
  const root = assetsDir()
  const appOrigin = (
    process.env.BETTER_AUTH_URL?.trim() || "http://localhost:3000"
  ).replace(/\/$/, "")

  return {
    async put({ key, body, contentType: _contentType }) {
      const absolute = join(root, key)
      await mkdir(dirname(absolute), { recursive: true })
      await writeFile(absolute, body)
      return {
        key,
        publicUrl: `${appOrigin}/api/templates/assets/file/${encodeURIComponent(key)}`,
      }
    },
    async delete(key) {
      const absolute = join(root, key)
      if (!existsSync(absolute)) {
        return
      }
      await unlink(absolute)
    },
    async openStream(key) {
      const absolute = join(root, key)
      if (!existsSync(absolute)) {
        throw AppError.notFound([
          { path: "key", message: "Asset file not found" },
        ])
      }
      return createReadStream(absolute)
    },
  }
}

export function getTemplateAssetStorage(): TemplateAssetStorage {
  const bucket = firstEnv("TEMPLATE_ASSETS_S3_BUCKET")
  if (bucket) {
    return createS3Storage(bucket)
  }
  return createLocalStorage()
}

export function isTemplateAssetS3Configured(): boolean {
  return Boolean(firstEnv("TEMPLATE_ASSETS_S3_BUCKET"))
}
