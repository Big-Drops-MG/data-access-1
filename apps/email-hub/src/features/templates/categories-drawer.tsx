"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Pencil, Plus, X } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { cn } from "@workspace/ui/lib/utils"

import { InlineErrorCard } from "@/components/app/inline-error-card"
import { StatusBadge } from "@/components/app/status-badge"
import {
  templatesOutlineControl,
  templatesPrimaryControl,
} from "@/features/templates/templates-ui"
import { apiJson, isApiError } from "@/lib/api-client"
import type { EmailCategoryJson } from "@/lib/email-categories/serialize"
import { listQueryKey } from "@/lib/query-keys"
import { listQueryOptions } from "@/lib/query-options"

type CategoriesDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  canWrite: boolean
}

type CategoryFormState = {
  key: string
  name: string
  description: string
  kind: EmailCategoryJson["kind"]
  defaultOptedIn: boolean
}

const EMPTY_FORM: CategoryFormState = {
  key: "",
  name: "",
  description: "",
  kind: "relationship",
  defaultOptedIn: true,
}

const fieldInputClass =
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-fg outline-none placeholder:text-fg-muted focus-visible:shadow-[0_0_0_3px_var(--ring)]"

function slugifyKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64)
}

export function CategoriesDrawer({
  open,
  onOpenChange,
  canWrite,
}: CategoriesDrawerProps) {
  const queryClient = useQueryClient()
  const categoriesQuery = useQuery({
    ...listQueryOptions("email-categories", () =>
      apiJson<{ data: EmailCategoryJson[] }>("/api/email-categories")
    ),
  })
  const categories = categoriesQuery.data?.data ?? []

  const [creating, setCreating] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<CategoryFormState>(EMPTY_FORM)
  const [keyTouched, setKeyTouched] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onOpenChange(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, onOpenChange])

  const createMutation = useMutation({
    mutationFn: () =>
      apiJson<EmailCategoryJson>("/api/email-categories", {
        method: "POST",
        body: JSON.stringify({
          key: form.key.trim(),
          name: form.name.trim(),
          description: form.description.trim() || null,
          kind: form.kind,
          default_opted_in: form.defaultOptedIn,
        }),
      }),
    onSuccess: async () => {
      toast.success("Category created")
      setCreating(false)
      setForm(EMPTY_FORM)
      setKeyTouched(false)
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("email-categories"),
      })
    },
    onError: (error) => {
      toast.error(
        isApiError(error) ? error.message : "Could not create category"
      )
    },
  })

  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      apiJson<EmailCategoryJson>(`/api/email-categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: form.name.trim(),
          description: form.description.trim() || null,
          kind: form.kind,
          default_opted_in: form.defaultOptedIn,
        }),
      }),
    onSuccess: async () => {
      toast.success("Category updated")
      setEditingId(null)
      setForm(EMPTY_FORM)
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("email-categories"),
      })
    },
    onError: (error) => {
      toast.error(
        isApiError(error) ? error.message : "Could not update category"
      )
    },
  })

  const saving = createMutation.isPending || updateMutation.isPending

  function startCreate() {
    createMutation.reset()
    updateMutation.reset()
    setEditingId(null)
    setForm(EMPTY_FORM)
    setKeyTouched(false)
    setCreating(true)
  }

  function startEdit(category: EmailCategoryJson) {
    createMutation.reset()
    updateMutation.reset()
    setCreating(false)
    setEditingId(category.id)
    setForm({
      key: category.key,
      name: category.name,
      description: category.description ?? "",
      kind: category.kind,
      defaultOptedIn: category.default_opted_in,
    })
  }

  function cancelForm() {
    createMutation.reset()
    updateMutation.reset()
    setCreating(false)
    setEditingId(null)
    setForm(EMPTY_FORM)
    setKeyTouched(false)
  }

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="categories-drawer-title"
          data-testid="categories-drawer"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/40"
            onClick={() => onOpenChange(false)}
            aria-hidden
          />

          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 320 }}
            className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-border bg-surface shadow-2xl"
          >
            <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
              <div className="min-w-0">
                <h2
                  id="categories-drawer-title"
                  className="text-lg font-semibold tracking-tight text-fg"
                >
                  Categories
                </h2>
                <p className="mt-0.5 text-sm text-fg-muted">
                  Manage email preference categories used by templates.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="Close categories drawer"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <X className="size-4" aria-hidden />
              </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {canWrite && !creating ? (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={startCreate}
                    className={templatesPrimaryControl()}
                    data-testid="categories-drawer-new"
                  >
                    <Plus className="size-3.5" strokeWidth={2} aria-hidden />
                    New category
                  </button>
                </div>
              ) : null}

              {creating ? (
                <form
                  className="space-y-3 rounded-lg border border-border bg-surface-2/40 p-4"
                  data-testid="categories-create-form"
                  onSubmit={(event) => {
                    event.preventDefault()
                    createMutation.mutate()
                  }}
                >
                  <p className="text-sm font-semibold text-fg">New category</p>

                  <div className="space-y-1">
                    <label
                      htmlFor="cat-create-name"
                      className="block text-xs font-medium text-fg-muted"
                    >
                      Name
                    </label>
                    <input
                      id="cat-create-name"
                      type="text"
                      required
                      value={form.name}
                      onChange={(event) => {
                        const name = event.target.value
                        setForm((prev) => ({
                          ...prev,
                          name,
                          key: keyTouched ? prev.key : slugifyKey(name),
                        }))
                      }}
                      placeholder="e.g. Weekly Digest"
                      className={fieldInputClass}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="cat-create-key"
                      className="block text-xs font-medium text-fg-muted"
                    >
                      Key
                    </label>
                    <input
                      id="cat-create-key"
                      type="text"
                      required
                      pattern="[a-z0-9_]+"
                      value={form.key}
                      onChange={(event) => {
                        setKeyTouched(true)
                        setForm((prev) => ({
                          ...prev,
                          key: event.target.value,
                        }))
                      }}
                      placeholder="weekly_digest"
                      className={cn(fieldInputClass, "font-mono text-[13px]")}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="cat-create-description"
                      className="block text-xs font-medium text-fg-muted"
                    >
                      Description
                    </label>
                    <input
                      id="cat-create-description"
                      type="text"
                      value={form.description}
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          description: event.target.value,
                        }))
                      }
                      placeholder="Optional description"
                      className={fieldInputClass}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="cat-create-kind"
                        className="block text-xs font-medium text-fg-muted"
                      >
                        Kind
                      </label>
                      <select
                        id="cat-create-kind"
                        value={form.kind}
                        onChange={(event) =>
                          setForm((prev) => ({
                            ...prev,
                            kind: event.target
                              .value as EmailCategoryJson["kind"],
                          }))
                        }
                        className={fieldInputClass}
                      >
                        <option value="relationship">Relationship</option>
                        <option value="transactional">Transactional</option>
                      </select>
                    </div>

                    <div className="flex items-end pb-2">
                      <label className="inline-flex items-center gap-2 text-sm text-fg">
                        <input
                          type="checkbox"
                          checked={form.defaultOptedIn}
                          onChange={(event) =>
                            setForm((prev) => ({
                              ...prev,
                              defaultOptedIn: event.target.checked,
                            }))
                          }
                          className="size-4 rounded border-border accent-primary"
                        />
                        Default opted in
                      </label>
                    </div>
                  </div>

                  {createMutation.isError ? (
                    <InlineErrorCard
                      message={
                        isApiError(createMutation.error)
                          ? createMutation.error.message
                          : "Could not create category."
                      }
                    />
                  ) : null}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={cancelForm}
                      disabled={saving}
                      className={templatesOutlineControl()}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className={templatesPrimaryControl()}
                      data-testid="categories-create-submit"
                    >
                      {createMutation.isPending ? "Creating…" : "Create"}
                    </button>
                  </div>
                </form>
              ) : null}

              {categoriesQuery.isError ? (
                <InlineErrorCard
                  message={
                    isApiError(categoriesQuery.error)
                      ? categoriesQuery.error.message
                      : "Could not load categories."
                  }
                  onRetry={() => {
                    void categoriesQuery.refetch()
                  }}
                />
              ) : null}

              {categoriesQuery.isPending && categories.length === 0 ? (
                <p className="py-8 text-center text-sm text-fg-muted">
                  Loading categories…
                </p>
              ) : categories.length === 0 ? (
                <p className="py-8 text-center text-sm text-fg-muted">
                  No categories yet.
                </p>
              ) : (
                <ul className="space-y-3" data-testid="categories-drawer-list">
                  {categories.map((category) => {
                    const isEditing = editingId === category.id
                    return (
                      <li
                        key={category.id}
                        className="rounded-lg border border-border bg-surface p-4"
                        data-testid="categories-drawer-item"
                      >
                        {isEditing ? (
                          <form
                            className="space-y-3"
                            onSubmit={(event) => {
                              event.preventDefault()
                              updateMutation.mutate(category.id)
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs text-fg-muted">
                                {category.key}
                              </span>
                            </div>

                            <div className="space-y-1">
                              <label
                                htmlFor={`cat-edit-name-${category.id}`}
                                className="block text-xs font-medium text-fg-muted"
                              >
                                Name
                              </label>
                              <input
                                id={`cat-edit-name-${category.id}`}
                                type="text"
                                required
                                value={form.name}
                                onChange={(event) =>
                                  setForm((prev) => ({
                                    ...prev,
                                    name: event.target.value,
                                  }))
                                }
                                className={fieldInputClass}
                              />
                            </div>

                            <div className="space-y-1">
                              <label
                                htmlFor={`cat-edit-desc-${category.id}`}
                                className="block text-xs font-medium text-fg-muted"
                              >
                                Description
                              </label>
                              <input
                                id={`cat-edit-desc-${category.id}`}
                                type="text"
                                value={form.description}
                                onChange={(event) =>
                                  setForm((prev) => ({
                                    ...prev,
                                    description: event.target.value,
                                  }))
                                }
                                className={fieldInputClass}
                              />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label
                                  htmlFor={`cat-edit-kind-${category.id}`}
                                  className="block text-xs font-medium text-fg-muted"
                                >
                                  Kind
                                </label>
                                <select
                                  id={`cat-edit-kind-${category.id}`}
                                  value={form.kind}
                                  onChange={(event) =>
                                    setForm((prev) => ({
                                      ...prev,
                                      kind: event.target
                                        .value as EmailCategoryJson["kind"],
                                    }))
                                  }
                                  className={fieldInputClass}
                                >
                                  <option value="relationship">
                                    Relationship
                                  </option>
                                  <option value="transactional">
                                    Transactional
                                  </option>
                                </select>
                              </div>

                              <div className="flex items-end pb-2">
                                <label className="inline-flex items-center gap-2 text-sm text-fg">
                                  <input
                                    type="checkbox"
                                    checked={form.defaultOptedIn}
                                    onChange={(event) =>
                                      setForm((prev) => ({
                                        ...prev,
                                        defaultOptedIn: event.target.checked,
                                      }))
                                    }
                                    className="size-4 rounded border-border accent-primary"
                                  />
                                  Default opted in
                                </label>
                              </div>
                            </div>

                            {updateMutation.isError ? (
                              <InlineErrorCard
                                message={
                                  isApiError(updateMutation.error)
                                    ? updateMutation.error.message
                                    : "Could not update category."
                                }
                              />
                            ) : null}

                            <div className="flex justify-end gap-2 pt-1">
                              <button
                                type="button"
                                onClick={cancelForm}
                                disabled={saving}
                                className={templatesOutlineControl()}
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={saving}
                                className={templatesPrimaryControl()}
                                data-testid="categories-edit-submit"
                              >
                                {updateMutation.isPending ? "Saving…" : "Save"}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-semibold text-fg">
                                  {category.name}
                                </p>
                                <StatusBadge
                                  variant={
                                    category.kind === "transactional"
                                      ? "info"
                                      : "neutral"
                                  }
                                >
                                  {category.kind === "transactional"
                                    ? "Transactional"
                                    : "Relationship"}
                                </StatusBadge>
                              </div>
                              <p className="font-mono text-xs text-fg-muted">
                                {category.key}
                              </p>
                              {category.description ? (
                                <p className="text-[13px] text-fg-muted">
                                  {category.description}
                                </p>
                              ) : null}
                              <p className="text-xs text-fg-muted">
                                Default opt-in:{" "}
                                <span className="font-medium text-fg">
                                  {category.default_opted_in ? "Yes" : "No"}
                                </span>
                              </p>
                            </div>
                            {canWrite ? (
                              <button
                                type="button"
                                onClick={() => startEdit(category)}
                                className={templatesOutlineControl(
                                  "h-8 px-2.5"
                                )}
                                data-testid={`categories-edit-${category.key}`}
                              >
                                <Pencil
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                  aria-hidden
                                />
                                Edit
                              </button>
                            ) : null}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </motion.aside>
        </div>
      ) : null}
    </AnimatePresence>
  )
}
