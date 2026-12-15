import { createReadStream, existsSync } from "node:fs"
import { mkdir, unlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Readable } from "node:stream"

import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { AppError } from "@workspace/shared"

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
  openLocalStream?: (key: string) => Readable
}

function requireAwsCredentials(): {
  accessKeyId: string
  secretAccessKey: string
} {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  if (!accessKeyId || !secretAccessKey) {
    throw AppError.unavailable([
      {
        path: "AWS_ACCESS_KEY_ID",
        message: "AWS credentials are required for template asset uploads",
      },
    ])
  }
  return { accessKeyId, secretAccessKey }
}

function publicUrlForS3Key(
  key: string,
  bucket: string,
  region: string
): string {
  const base = process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL?.trim()
  if (base) {
    return `${base.replace(/\/$/, "")}/${key}`
  }
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`
}

function createS3Storage(bucket: string): TemplateAssetStorage {
  const region =
    process.env.TEMPLATE_ASSETS_S3_REGION?.trim() ||
    process.env.SES_REGION?.trim() ||
    "us-east-1"
  const credentials = requireAwsCredentials()
  const client = new S3Client({ region, credentials })

  return {
    async put({ key, body, contentType }) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: "public, max-age=31536000, immutable",
        })
      )
      return { key, publicUrl: publicUrlForS3Key(key, bucket, region) }
    },
    async delete(key) {
      await client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: key,
        })
      )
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
    openLocalStream(key) {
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
  const bucket = process.env.TEMPLATE_ASSETS_S3_BUCKET?.trim()
  if (bucket) {
    return createS3Storage(bucket)
  }
  return createLocalStorage()
}

export function isTemplateAssetS3Configured(): boolean {
  return Boolean(process.env.TEMPLATE_ASSETS_S3_BUCKET?.trim())
}
