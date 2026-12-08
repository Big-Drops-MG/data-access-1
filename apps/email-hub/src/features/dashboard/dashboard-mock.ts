import { eachDay, type EngagementRow, type SendingRow } from "./model"

function daySeed(day: string): number {
  let hash = 0
  for (let index = 0; index < day.length; index += 1) {
    hash = (hash * 31 + day.charCodeAt(index)) >>> 0
  }
  return hash
}

export function mockSendingRows(from: string, to: string): SendingRow[] {
  return eachDay(from, to).map((day) => {
    const seed = daySeed(day)
    const wave = (seed % 7) / 6
    const weekendDip = seed % 7 >= 5 ? 0.55 : 1
    const sent = Math.round((4200 + wave * 7800) * weekendDip)
    const bounceHard = Math.round(sent * 0.008)
    const bounceSoft = Math.round(sent * 0.012)
    const complaint = Math.max(1, Math.round(sent * 0.0004))
    const delivered = Math.max(0, sent - bounceHard - bounceSoft)

    return {
      day,
      sent,
      delivered,
      bounce_hard: bounceHard,
      bounce_soft: bounceSoft,
      complaint,
    }
  })
}

export function mockEngagementRows(from: string, to: string): EngagementRow[] {
  return mockSendingRows(from, to).map((row) => {
    const seed = daySeed(row.day)
    const openRate = 0.18 + (seed % 9) / 100
    const clickRate = 0.025 + (seed % 5) / 1000
    const unsubRate = 0.0015 + (seed % 4) / 10000
    return {
      day: row.day,
      opens: Math.round(row.delivered * openRate),
      clicks: Math.round(row.delivered * clickRate),
      unsubscribes: Math.round(row.delivered * unsubRate),
    }
  })
}
