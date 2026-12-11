import type { Metadata } from "next"

import { RecipientsSeedsPage } from "@/features/recipients/recipients-seeds-page"
import { getSession } from "@/lib/auth"
import { hasAtLeastRole } from "@/lib/permissions"

export const metadata: Metadata = {
  title: "Seed accounts",
}

export default async function Page() {
  const session = await getSession()
  const canImport = hasAtLeastRole(session, "operator")
  return <RecipientsSeedsPage canImport={canImport} />
}
