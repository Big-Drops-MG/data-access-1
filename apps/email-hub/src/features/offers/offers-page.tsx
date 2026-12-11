"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useState } from "react"
import { toast } from "sonner"

import { InlineErrorCard } from "@/components/app/inline-error-card"
import { PageHeader } from "@/components/app/page-header"
import {
  fetchOffers,
  refreshOffer,
  updateOfferUnsubscribe,
} from "@/features/offers/api"
import {
  OfferUnsubscribeSettings,
  type OfferUnsubscribeMode,
} from "@/features/offers/offer-unsubscribe-settings"
import {
  offersOutlineControl,
  offersPrimaryControl,
} from "@/features/offers/offers-ui"
import { isApiError } from "@/lib/api-client"
import type { OfferListItemJson } from "@/lib/offers/serialize"
import { listQueryKey } from "@/lib/query-keys"

type OffersPageProps = {
  canImportOffer?: boolean
}

export function OffersPage({ canImportOffer = false }: OffersPageProps) {
  const queryClient = useQueryClient()
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [refreshingId, setRefreshingId] = useState<string | null>(null)
  const [selectedOffer, setSelectedOffer] = useState<OfferListItemJson | null>(
    null
  )
  const [draftMode, setDraftMode] = useState<OfferUnsubscribeMode>("optizmo")
  const [draftOneClick, setDraftOneClick] = useState(false)

  const list = useQuery({
    queryKey: listQueryKey("offers", { status: "active", limit: 200 }),
    queryFn: () => fetchOffers({ status: "active", limit: 200 }),
  })

  const refresh = useMutation({
    mutationFn: (offerId: string) => refreshOffer(offerId),
    onMutate: (offerId) => {
      setRefreshError(null)
      setRefreshingId(offerId)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("offers", { status: "active", limit: 200 }),
      })
    },
    onError: (error) => {
      setRefreshError(
        isApiError(error) ? error.message : "Could not refresh offer."
      )
    },
    onSettled: () => {
      setRefreshingId(null)
    },
  })

  const saveUnsubscribe = useMutation({
    mutationFn: (input: {
      offerId: string
      unsubscribe_mode: OfferUnsubscribeMode
      optizmo_one_click: boolean
    }) =>
      updateOfferUnsubscribe(input.offerId, {
        unsubscribe_mode: input.unsubscribe_mode,
        optizmo_one_click: input.optizmo_one_click,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("offers", { status: "active", limit: 200 }),
      })
      toast.success("Unsubscribe settings saved (affects future sends only).")
      setSelectedOffer(null)
    },
    onError: (error) => {
      toast.error(
        isApiError(error)
          ? error.message
          : "Could not save unsubscribe settings."
      )
    },
  })

  function openSettings(row: OfferListItemJson) {
    setSelectedOffer(row)
    setDraftMode(row.unsubscribe_mode)
    setDraftOneClick(row.optizmo_one_click)
  }

  const hubOrigin =
    typeof window !== "undefined" ? window.location.origin : undefined

  const rows = list.data?.data ?? []

  return (
    <div className="space-y-6" data-testid="offers-page">
      <PageHeader
        title="Offers"
        description="Everflow offers used for engagement sends and suppression sync."
        actions={
          canImportOffer ? (
            <Link
              href="/offers/new"
              className={offersPrimaryControl()}
              data-testid="offers-import"
            >
              Import offer
            </Link>
          ) : undefined
        }
      />

      {list.isError ? (
        <InlineErrorCard
          message={
            isApiError(list.error)
              ? list.error.message
              : "Could not load offers."
          }
          requestId={isApiError(list.error) ? list.error.requestId : null}
          onRetry={() => {
            void list.refetch()
          }}
        />
      ) : null}

      {refreshError ? (
        <InlineErrorCard
          message={refreshError}
          onRetry={() => setRefreshError(null)}
        />
      ) : null}

      <section
        aria-label="Offer list"
        className="overflow-hidden rounded-xl border border-border bg-surface"
      >
        <table className="w-full border-collapse text-left text-sm">
          <thead className="border-b border-border bg-surface-2 text-[12px] tracking-wide text-fg-muted uppercase">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Everflow ID
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Unsubscribe
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Mailer key
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Last synced
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-8 text-fg-muted"
                  data-testid="offers-list-loading"
                >
                  Loading offers…
                </td>
              </tr>
            ) : null}
            {!list.isLoading && rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-fg-muted">
                  No offers yet.
                  {canImportOffer ? (
                    <>
                      {" "}
                      <Link href="/offers/new" className="underline">
                        Import offer
                      </Link>
                    </>
                  ) : null}
                </td>
              </tr>
            ) : null}
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-b border-border last:border-b-0"
              >
                <td className="px-4 py-3 font-medium text-fg">{row.name}</td>
                <td className="px-4 py-3 text-fg-muted">
                  {row.everflow_offer_id ?? row.external_ref}
                </td>
                <td className="px-4 py-3 text-fg-muted capitalize">
                  {row.status}
                </td>
                <td className="px-4 py-3 text-fg-muted">
                  {row.unsubscribe_mode === "optizmo" ? "Optizmo" : "Email Hub"}
                </td>
                <td className="px-4 py-3 text-fg-muted">
                  {row.has_optizmo_mailer_access_key ? "Stored" : "Missing"}
                </td>
                <td className="px-4 py-3 text-fg-muted">
                  {row.last_synced_at
                    ? new Date(row.last_synced_at).toLocaleString()
                    : "—"}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={offersOutlineControl()}
                      data-testid={`offers-unsubscribe-settings-${row.id}`}
                      onClick={() => openSettings(row)}
                    >
                      {canImportOffer ? "Unsubscribe" : "View unsubscribe"}
                    </button>
                    {canImportOffer && row.everflow_offer_id != null ? (
                      <button
                        type="button"
                        className={offersOutlineControl()}
                        data-testid={`offers-refresh-${row.id}`}
                        disabled={refreshingId === row.id || refresh.isPending}
                        onClick={() => {
                          refresh.mutate(row.id)
                        }}
                      >
                        {refreshingId === row.id
                          ? "Refreshing…"
                          : "Refresh from Everflow"}
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {selectedOffer ? (
        <section
          aria-label="Offer unsubscribe settings"
          className="space-y-5 rounded-xl border border-border bg-surface p-6 shadow-sm"
          data-testid="offer-settings-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-fg">
              {selectedOffer.name} — Unsubscribe settings
            </h2>
            <button
              type="button"
              className={offersOutlineControl()}
              onClick={() => setSelectedOffer(null)}
            >
              Close
            </button>
          </div>
          <OfferUnsubscribeSettings
            mode={draftMode}
            optizmoOneClick={draftOneClick}
            optizmoUrl={selectedOffer.unsubscribe_url}
            hubOrigin={hubOrigin}
            disabled={!canImportOffer || saveUnsubscribe.isPending}
            onModeChange={setDraftMode}
            onOptizmoOneClickChange={setDraftOneClick}
          />
          {canImportOffer ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={offersPrimaryControl()}
                data-testid="offer-unsub-save"
                disabled={saveUnsubscribe.isPending}
                onClick={() => {
                  saveUnsubscribe.mutate({
                    offerId: selectedOffer.id,
                    unsubscribe_mode: draftMode,
                    optizmo_one_click: draftOneClick,
                  })
                }}
              >
                {saveUnsubscribe.isPending ? "Saving…" : "Save settings"}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {canImportOffer ? (
        <p className="text-sm text-fg-muted">
          Need another campaign?{" "}
          <Link
            href="/offers/new"
            className={offersOutlineControl(
              "border-0 bg-transparent px-0 shadow-none hover:bg-transparent"
            )}
          >
            Import offer
          </Link>
        </p>
      ) : null}
    </div>
  )
}
