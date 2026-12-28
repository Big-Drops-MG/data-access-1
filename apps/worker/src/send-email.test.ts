import type { Recipient } from "@workspace/db"
import { MailTransportError, createSmtpTransport } from "@workspace/emails"
import { TemplateRenderError } from "@workspace/emails/render"
import type { SendCheckSkipReason } from "@workspace/shared"
import { UnrecoverableError } from "bullmq"
import { describe, expect, it, vi } from "vitest"

import {
  classifySendFailure,
  processSendEmailJob,
  renderQueuedEmail,
  SEND_EMAIL_WORKER_CONCURRENCY,
  SendingSafetyBlockedError,
  sendEmailWorkerOptions,
  sendFailureReason,
  type QueuedSendContext,
  type SendEmailJobDeps,
} from "./send-email.js"

const MESSAGE_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d44"

function recipient(): Recipient {
  const now = new Date("2026-10-30T12:00:00.000Z")
  return {
    id: "01900000-0000-7000-8000-000000000047",
    email: "ada@example.com",
    emailHash: "hash",
    firstName: null,
    lastName: null,
    externalUserId: null,
    tier: "standard",
    tierUpdatedAt: now,
    status: "active",
    createdAt: now,
    updatedAt: now,
    lastEmailedAt: null,
  }
}

function queuedContext(): QueuedSendContext {
  return {
    messageId: MESSAGE_ID,
    recipient: recipient(),
    emailType: "engagement",
    offerId: null,
    categoryId: "01900000-0000-7000-8000-000000000048",
    subject: "Hello",
    bodySource: "<p>Hi Ada</p>",
    fromName: "Big Drops",
    fromEmail: "news@example.com",
    replyTo: "reply@example.com",
    mergeData: {},
    unsubscribeUrl: "https://example.com/unsubscribe/ada",
    postalAddress: "1 Market Street, San Francisco, CA 94105",
  }
}

function sesError(
  name: string,
  statusCode: number,
  message = name
): MailTransportError {
  const cause = new Error(message)
  cause.name = name
  Object.assign(cause, { $metadata: { httpStatusCode: statusCode } })
  return new MailTransportError("SES send failed", { cause })
}

function deps(overrides: Partial<SendEmailJobDeps> = {}) {
  const send = vi.fn(async () => ({ providerMessageId: "ses-1" }))
  const markSent = vi.fn(async () => undefined)
  const markFailed = vi.fn(async () => undefined)
  const pauseQueue = vi.fn(async () => undefined)
  const openAccountPausedAlert = vi.fn(async () => undefined)
  const claim = vi.fn(async () => true)
  const releaseClaim = vi.fn(async () => undefined)
  const skipIfSendChecksFail = vi.fn(
    async (): Promise<SendCheckSkipReason | null> => null
  )
  const load = vi.fn(async () => ({
    state: "queued" as const,
    context: queuedContext(),
  }))

  return {
    load,
    transport: { send },
    ...overrides,
    send,
    markSent,
    markFailed,
    pauseQueue,
    openAccountPausedAlert,
    claim,
    releaseClaim,
    skipIfSendChecksFail,
  }
}

describe("send-email worker options", () => {
  it("limits SES to SES_MAX_SEND_RATE per second at concurrency 10", () => {
    expect(
      sendEmailWorkerOptions({
        MAIL_TRANSPORT: "ses",
        SES_MAX_SEND_RATE: "14",
      })
    ).toEqual({
      concurrency: SEND_EMAIL_WORKER_CONCURRENCY,
      limiter: { max: 14, duration: 1_000 },
    })
    expect(SEND_EMAIL_WORKER_CONCURRENCY).toBe(10)
  })

  it("omits the limiter for SMTP", () => {
    expect(
      sendEmailWorkerOptions({
        MAIL_TRANSPORT: "smtp",
      })
    ).toEqual({ concurrency: 10 })
  })
})

describe("renderQueuedEmail", { timeout: 20_000 }, () => {
  it("groups a campaign across recipients while keeping individual X-EH-IDs", async () => {
    const context = { ...queuedContext(), sendId: "campaign-1" }
    const first = await renderQueuedEmail(context)
    const second = await renderQueuedEmail({ ...context, messageId: "another" })
    expect(first.feedbackId).toBe(
      "send-campaign-1:production-engagement:emailhub"
    )
    expect(second.feedbackId).toBe(first.feedbackId)
    expect(second.ehId).not.toBe(first.ehId)
  })

  it("builds the sender, subject, and plain text from the pinned template", async () => {
    const rendered = await renderQueuedEmail(queuedContext())
    expect(rendered.from).toBe('"Big Drops" <news@example.com>')
    expect(rendered.to).toBe("ada@example.com")
    expect(rendered.replyTo).toBe("reply@example.com")
    expect(rendered.subject).toBe("Hello")
    expect(rendered.html).toContain("Hi Ada")
    expect(rendered.text).toContain("Hi Ada")
    expect(rendered.unsubscribeUrl).toBe("https://example.com/unsubscribe/ada")
    expect(rendered.ehId).toBe(MESSAGE_ID)
    expect(rendered.feedbackId).toBe(
      `category-${queuedContext().categoryId}:production-engagement:emailhub`
    )
    expect(rendered.html).toContain("1 Market Street, San Francisco, CA 94105")
    expect(rendered.text).toContain("1 Market Street, San Francisco, CA 94105")
  })

  it("merges recipient data and keeps the unsubscribe URL for the transport", async () => {
    const rendered = await renderQueuedEmail({
      ...queuedContext(),
      bodySource: "<p>Hello {{first_name}}</p>",
      subject: "Hi {{first_name}}",
      mergeData: { first_name: "Ada" },
    })
    expect(rendered.subject).toBe("Hi Ada")
    expect(rendered.html).toContain("Hello Ada")
    expect(rendered.text).toContain("Hello Ada")
    expect(rendered.html).not.toContain("{{first_name}}")
    expect(rendered.unsubscribeUrl).toBe("https://example.com/unsubscribe/ada")
  })

  it("quotes a display name and omits a blank reply-to", async () => {
    const rendered = await renderQueuedEmail({
      ...queuedContext(),
      fromName: 'Acme "Mail"',
      replyTo: "  ",
      bodySource: "Plain body",
    })
    expect(rendered.from).toBe('"Acme \\"Mail\\"" <news@example.com>')
    expect(rendered.replyTo).toBeUndefined()
    expect(rendered.text).toContain("Plain body")
  })

  it("builds Hub page + one-click URLs for thank-you / feedback", async () => {
    const rendered = await renderQueuedEmail(
      {
        ...queuedContext(),
        emailType: "thank_you",
        offerId: "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d22",
        offerUnsubscribeMode: "custom",
        unsubscribeUrl: undefined,
      },
      {
        origin: "http://127.0.0.1:3000",
        secret: "test-unsubscribe-secret",
      }
    )
    expect(rendered.unsubscribeUrl).toMatch(
      /^http:\/\/127\.0\.0\.1:3000\/unsubscribe\/v2\./
    )
    expect(rendered.listUnsubscribeUrl).toMatch(
      /^http:\/\/127\.0\.0\.1:3000\/api\/u\/v2\./
    )
    expect(rendered.oneClickUnsubscribe).toBe(true)
    expect(rendered.html).toContain(rendered.unsubscribeUrl)
  })

  it("uses Optizmo link with List-Unsubscribe-Post for thank-you in optizmo mode", async () => {
    const rendered = await renderQueuedEmail({
      ...queuedContext(),
      emailType: "thank_you",
      offerUnsubscribeMode: "optizmo",
      offerOptizmoOneClick: false,
      unsubscribeUrl: "https://optizmo.example/optout/123",
    })
    expect(rendered.unsubscribeUrl).toBe("https://optizmo.example/optout/123")
    expect(rendered.listUnsubscribeUrl).toBe(
      "https://optizmo.example/optout/123"
    )
    expect(rendered.oneClickUnsubscribe).toBe(true)
  })

  it("includes List-Unsubscribe-Post in optizmo mode for engagement", async () => {
    const rendered = await renderQueuedEmail({
      ...queuedContext(),
      emailType: "engagement",
      offerUnsubscribeMode: "optizmo",
      offerOptizmoOneClick: true,
      unsubscribeUrl: "https://optizmo.example/optout/123",
    })
    expect(rendered.unsubscribeUrl).toBe("https://optizmo.example/optout/123")
    expect(rendered.listUnsubscribeUrl).toBe(
      "https://optizmo.example/optout/123"
    )
    expect(rendered.oneClickUnsubscribe).toBe(true)
  })

  it("uses Everflow URL with List-Unsubscribe-Post for engagement", async () => {
    const rendered = await renderQueuedEmail(queuedContext())
    expect(rendered.unsubscribeUrl).toBe("https://example.com/unsubscribe/ada")
    expect(rendered.listUnsubscribeUrl).toBe(
      "https://example.com/unsubscribe/ada"
    )
    expect(rendered.oneClickUnsubscribe).toBe(true)
  })

  it("injects a Hub token into the custom landing-page URL and keeps List-Unsubscribe on Hub", async () => {
    const rendered = await renderQueuedEmail(
      {
        ...queuedContext(),
        emailType: "engagement",
        offerId: "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d22",
        offerUnsubscribeMode: "custom",
        unsubscribeUrl: undefined,
        customUnsubscribeUrl: "https://autoinsurance.quotifii.com/unsubscribe",
      },
      {
        origin: "http://127.0.0.1:3000",
        secret: "test-unsubscribe-secret",
      }
    )
    expect(rendered.unsubscribeUrl).toMatch(
      /^https:\/\/autoinsurance\.quotifii\.com\/unsubscribe\?token=v2\./
    )
    expect(rendered.listUnsubscribeUrl).toMatch(
      /^http:\/\/127\.0\.0\.1:3000\/api\/u\/v2\./
    )
    const footerToken = new URL(rendered.unsubscribeUrl!).searchParams.get(
      "token"
    )
    const listToken = rendered.listUnsubscribeUrl!.split("/").at(-1)
    expect(footerToken).toBe(listToken)
    expect(rendered.oneClickUnsubscribe).toBe(true)
    expect(rendered.html).toContain(rendered.unsubscribeUrl)
  })

  it("supports {token} placeholders in custom unsubscribe URLs", async () => {
    const rendered = await renderQueuedEmail(
      {
        ...queuedContext(),
        emailType: "engagement",
        offerId: "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d22",
        offerUnsubscribeMode: "custom",
        unsubscribeUrl: undefined,
        customUnsubscribeUrl:
          "https://autoinsurance.quotifii.com/unsubscribe?token={token}",
      },
      {
        origin: "http://127.0.0.1:3000",
        secret: "test-unsubscribe-secret",
      }
    )
    expect(rendered.unsubscribeUrl).toMatch(
      /^https:\/\/autoinsurance\.quotifii\.com\/unsubscribe\?token=v2\./
    )
    expect(rendered.unsubscribeUrl).not.toContain("{token}")
  })

  it("does not mint a Hub token for engagement without an Everflow URL", async () => {
    await expect(
      renderQueuedEmail({
        ...queuedContext(),
        unsubscribeUrl: undefined,
      })
    ).rejects.toMatchObject({
      code: "compliance",
      message: "Offer Optizmo unsubscribe URL is missing",
    })
  })

  it("surfaces Hub unsubscribe config failures distinctly", async () => {
    await expect(
      renderQueuedEmail({
        ...queuedContext(),
        emailType: "thank_you",
        unsubscribeUrl: undefined,
        postalAddress: "100 Test Street, Austin, TX 78701",
      })
    ).rejects.toMatchObject({
      code: "compliance",
      message: "Hub unsubscribe origin or secret is not configured",
    })
  })

  it("rejects a blank postal address after Hub unsubscribe is configured", async () => {
    await expect(
      renderQueuedEmail(
        {
          ...queuedContext(),
          emailType: "thank_you",
          unsubscribeUrl: undefined,
          postalAddress: undefined,
        },
        {
          origin: "http://127.0.0.1:3000",
          secret: "test-unsubscribe-secret",
        }
      )
    ).rejects.toMatchObject({
      code: "compliance",
      message: "Postal address is required",
    })
  })
})

describe("classifySendFailure", () => {
  it("retries throttling and 5xx", () => {
    expect(classifySendFailure(sesError("ThrottlingException", 429))).toBe(
      "retry"
    )
    expect(
      classifySendFailure(
        sesError("InternalServerException", 500, "unavailable")
      )
    ).toBe("retry")
    expect(classifySendFailure(new Error("socket hang up"))).toBe("retry")
  })

  it("rejects a render timeout instead of retrying it", () => {
    expect(
      classifySendFailure(
        new TemplateRenderError("timeout", "Rendering exceeded 5000ms")
      )
    ).toBe("rejected")
  })

  it("keeps distinct compliance reasons in failure_reason", () => {
    const postal = new TemplateRenderError(
      "compliance",
      "Postal address is required"
    )
    expect(classifySendFailure(postal)).toBe("rejected")
    expect(sendFailureReason(postal)).toBe(
      "TemplateRenderError: Postal address is required"
    )
    expect(
      sendFailureReason(
        new TemplateRenderError(
          "compliance",
          "Offer unsubscribe URL is missing"
        )
      )
    ).toBe("TemplateRenderError: Offer unsubscribe URL is missing")
  })

  it("rejects MessageRejected and local transport errors", () => {
    expect(classifySendFailure(sesError("MessageRejected", 400))).toBe(
      "rejected"
    )
    expect(
      classifySendFailure(
        new MailTransportError("html and text bodies are required")
      )
    ).toBe("rejected")
  })

  it("rejects other permanent 4xx responses", () => {
    expect(
      classifySendFailure(sesError("MailFromDomainNotVerifiedException", 400))
    ).toBe("rejected")
  })

  it("treats account pause separately from other 4xx", () => {
    expect(
      classifySendFailure(sesError("AccountSendingPausedException", 400))
    ).toBe("account_paused")
  })

  it("retries when SES sending safety blocks dispatch", () => {
    expect(classifySendFailure(new SendingSafetyBlockedError())).toBe("retry")
  })
})

describe("processSendEmailJob", () => {
  it("sends a queued message and stores sent with ses_message_id", async () => {
    const jobDeps = deps()
    await processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)

    expect(jobDeps.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "ada@example.com",
        subject: "Hello",
        html: expect.stringContaining("Hi Ada") as string,
        text: expect.stringContaining("Hi Ada") as string,
        unsubscribeUrl: "https://example.com/unsubscribe/ada",
        ehId: MESSAGE_ID,
      })
    )
    expect(jobDeps.markSent).toHaveBeenCalledWith(
      MESSAGE_ID,
      "ses-1",
      expect.any(Date)
    )
    expect(jobDeps.markFailed).not.toHaveBeenCalled()
    expect(jobDeps.releaseClaim).not.toHaveBeenCalled()
  })

  it("does not send when the queued claim was already taken", async () => {
    const jobDeps = deps()
    jobDeps.claim.mockResolvedValue(false)
    await processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    expect(jobDeps.send).not.toHaveBeenCalled()
  })

  it("does not send when the message is no longer queued", async () => {
    const jobDeps = deps({
      load: vi.fn(async () => ({ state: "not_queued" as const })),
    })
    await processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    expect(jobDeps.send).not.toHaveBeenCalled()
    expect(jobDeps.skipIfSendChecksFail).not.toHaveBeenCalled()
  })

  it("skips a suppressed message without sending", async () => {
    const jobDeps = deps()
    jobDeps.skipIfSendChecksFail.mockResolvedValue("suppressed")

    await processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)

    expect(jobDeps.skipIfSendChecksFail).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: MESSAGE_ID })
    )
    expect(jobDeps.send).not.toHaveBeenCalled()
    expect(jobDeps.claim).not.toHaveBeenCalled()
  })

  it("does not hand an empty body to the SMTP sender", async () => {
    const sendMail = vi.fn()
    const jobDeps = deps({
      load: vi.fn(async () => ({
        state: "queued" as const,
        context: { ...queuedContext(), bodySource: "   " },
      })),
      transport: createSmtpTransport({
        host: "127.0.0.1",
        port: 1025,
        sender: { sendMail },
      }),
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(UnrecoverableError)
    expect(sendMail).not.toHaveBeenCalled()
    expect(jobDeps.markFailed).toHaveBeenCalled()
  })

  it("does not send when template rendering fails", async () => {
    const sendMail = vi.fn()
    const jobDeps = deps({
      load: vi.fn(async () => ({
        state: "queued" as const,
        context: {
          ...queuedContext(),
          bodySource:
            'import fs from "node:fs"\nexport default function T(){ return null }',
        },
      })),
      transport: createSmtpTransport({
        host: "127.0.0.1",
        port: 1025,
        sender: { sendMail },
      }),
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(UnrecoverableError)
    expect(sendMail).not.toHaveBeenCalled()
    expect(jobDeps.markFailed).toHaveBeenCalled()
  })

  it("retries a 5xx response and releases the claim", async () => {
    const error = sesError("InternalServerException", 503, "unavailable")
    const jobDeps = deps({
      transport: { send: vi.fn(async () => Promise.reject(error)) },
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBe(error)
    expect(jobDeps.markFailed).not.toHaveBeenCalled()
    expect(jobDeps.markSent).not.toHaveBeenCalled()
    expect(jobDeps.releaseClaim).toHaveBeenCalledWith(MESSAGE_ID)
  })

  it("retries throttling and releases the claim", async () => {
    const error = sesError("ThrottlingException", 429)
    const jobDeps = deps({
      transport: { send: vi.fn(async () => Promise.reject(error)) },
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBe(error)
    expect(jobDeps.markFailed).not.toHaveBeenCalled()
    expect(jobDeps.pauseQueue).not.toHaveBeenCalled()
    expect(jobDeps.releaseClaim).toHaveBeenCalledWith(MESSAGE_ID)
  })

  it("keeps the claim when the provider accepted and saving the id fails", async () => {
    const jobDeps = deps()
    jobDeps.markSent.mockRejectedValue(new Error("status update failed"))

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toThrow("status update failed")
    expect(jobDeps.send).toHaveBeenCalledTimes(1)
    expect(jobDeps.releaseClaim).not.toHaveBeenCalled()
    expect(jobDeps.markFailed).not.toHaveBeenCalled()
  })

  it("fails the message when the provider returns an empty id", async () => {
    const jobDeps = deps({
      transport: {
        send: vi.fn(async () => ({ providerMessageId: "  " })),
      },
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(UnrecoverableError)
    expect(jobDeps.markSent).not.toHaveBeenCalled()
    expect(jobDeps.releaseClaim).not.toHaveBeenCalled()
    expect(jobDeps.markFailed).toHaveBeenCalledWith(
      MESSAGE_ID,
      expect.stringContaining("message id")
    )
  })

  it("marks a rejected send failed and does not retry", async () => {
    const jobDeps = deps({
      transport: {
        send: vi.fn(async () =>
          Promise.reject(
            sesError("MessageRejected", 400, "Address blacklisted")
          )
        ),
      },
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(UnrecoverableError)
    expect(jobDeps.markFailed).toHaveBeenCalledWith(
      MESSAGE_ID,
      expect.stringContaining("MessageRejected")
    )
    expect(jobDeps.pauseQueue).not.toHaveBeenCalled()
  })

  it("pauses the queue and alerts when the account is paused", async () => {
    const error = sesError("AccountSendingPausedException", 400)
    const jobDeps = deps({
      transport: { send: vi.fn(async () => Promise.reject(error)) },
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBe(error)
    expect(jobDeps.pauseQueue).toHaveBeenCalledOnce()
    expect(jobDeps.openAccountPausedAlert).toHaveBeenCalledOnce()
    expect(jobDeps.markFailed).not.toHaveBeenCalled()
    expect(jobDeps.releaseClaim).toHaveBeenCalledWith(MESSAGE_ID)
  })

  it("fails a queued message that is missing its template or sender", async () => {
    const jobDeps = deps({
      load: vi.fn(async () => ({
        state: "unsendable" as const,
        messageId: MESSAGE_ID,
        failureReason:
          "queued message is missing template, sender, or recipient",
      })),
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(UnrecoverableError)
    expect(jobDeps.markFailed).toHaveBeenCalledWith(
      MESSAGE_ID,
      "queued message is missing template, sender, or recipient"
    )
    expect(jobDeps.send).not.toHaveBeenCalled()
  })

  it("does not dispatch while SES sending safety is blocked", async () => {
    const jobDeps = deps({
      sendingBlocked: vi.fn(async () => true),
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(SendingSafetyBlockedError)
    expect(jobDeps.send).not.toHaveBeenCalled()
    expect(jobDeps.claim).not.toHaveBeenCalled()
    expect(jobDeps.markFailed).not.toHaveBeenCalled()
  })

  it("releases an in-flight claim when safety blocks just before dispatch", async () => {
    let checks = 0
    const jobDeps = deps({
      sendingBlocked: vi.fn(async () => {
        checks += 1
        return checks > 1
      }),
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(SendingSafetyBlockedError)
    expect(jobDeps.claim).toHaveBeenCalledOnce()
    expect(jobDeps.releaseClaim).toHaveBeenCalledWith(MESSAGE_ID)
    expect(jobDeps.send).not.toHaveBeenCalled()
    expect(jobDeps.markFailed).not.toHaveBeenCalled()
  })

  it("fails closed when the safety state cannot be read", async () => {
    const jobDeps = deps({
      sendingBlocked: vi.fn(async () =>
        Promise.reject(new Error("redis down"))
      ),
    })

    await expect(
      processSendEmailJob({ message_id: MESSAGE_ID }, jobDeps)
    ).rejects.toBeInstanceOf(SendingSafetyBlockedError)
    expect(jobDeps.send).not.toHaveBeenCalled()
    expect(jobDeps.claim).not.toHaveBeenCalled()
  })
})
