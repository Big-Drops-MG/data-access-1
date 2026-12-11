"use client"

import { useId, useState } from "react"
import { CalendarIcon } from "lucide-react"

import {
  formatEtDate,
  formatEtDateTime,
  formatEtTime,
  resolveEtWallTime,
} from "@workspace/shared/client"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog"
import { Button } from "@workspace/ui/components/button"
import { Calendar } from "@workspace/ui/components/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { cn } from "@workspace/ui/lib/utils"

type EtDateTimePickerProps = {
  /** Controlled UTC instant (ISO string or Date). */
  value?: Date | string | null
  /** Called with a UTC Date once the Eastern wall time is resolved. */
  onChange: (utc: Date) => void
  dateLabel?: string
  timeLabel?: string
  /** Optional heading rendered in inline header (left). */
  title?: string
  titleId?: string
  disabled?: boolean
  /** Block selecting Eastern calendar days before today. */
  disablePastDates?: boolean
  /** Show the resolved UTC ISO string under the fields (useful on /ui-kit). */
  showUtcPreview?: boolean
  /** Stack date/time fields vertically (`column`) or side-by-side from `sm` (`row`). */
  layout?: "row" | "column"
  /** Popover trigger (default) or always-visible calendar. */
  dateDisplay?: "popover" | "inline"
  className?: string
  "data-testid"?: string
}

type AmbiguousChoice = {
  earlier: Date
  later: Date
}

const HOURS = Array.from({ length: 24 }, (_, hour) =>
  String(hour).padStart(2, "0")
)
const MINUTES = Array.from({ length: 60 }, (_, minute) =>
  String(minute).padStart(2, "0")
)
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, month) => ({
  value: String(month),
  label: new Date(2020, month, 1).toLocaleString("en-US", { month: "short" }),
}))
const END_YEAR = 2035

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (value == null || value === "") {
    return null
  }
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function parseEtDate(value: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined
  }
  const [year, month, day] = value.split("-").map(Number)
  if (year == null || month == null || day == null) {
    return undefined
  }
  return new Date(year, month - 1, day)
}

function toEtDateString(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function formatEtDateLabel(value: string): string {
  const date = parseEtDate(value)
  if (!date) {
    return ""
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date)
}

function selectedMonthFromValue(value: Date | null, fallback: Date): Date {
  if (!value) {
    return new Date(fallback.getFullYear(), fallback.getMonth(), 1)
  }
  const et = parseEtDate(formatEtDate(value))
  if (!et) {
    return new Date(fallback.getFullYear(), fallback.getMonth(), 1)
  }
  return new Date(et.getFullYear(), et.getMonth(), 1)
}

function parseWall(dateValue: string, timeValue: string) {
  if (!dateValue || !timeValue) {
    return null
  }
  const [year, month, day] = dateValue.split("-").map(Number)
  const [hour, minute] = timeValue.split(":").map(Number)
  if (
    year == null ||
    month == null ||
    day == null ||
    hour == null ||
    minute == null ||
    Number.isNaN(year) ||
    Number.isNaN(month) ||
    Number.isNaN(day) ||
    Number.isNaN(hour) ||
    Number.isNaN(minute)
  ) {
    return null
  }
  return { year, month, day, hour, minute, second: 0 }
}

/**
 * Eastern date + time inputs. Converts to UTC for the API (SD#12.7).
 * Rejects spring-forward gaps; asks which occurrence on fall-back overlaps.
 */
export function EtDateTimePicker({
  value = null,
  onChange,
  dateLabel = "Date (ET)",
  timeLabel = "Time (ET)",
  title,
  titleId,
  disabled = false,
  disablePastDates = false,
  showUtcPreview = true,
  layout = "row",
  dateDisplay = "popover",
  className,
  "data-testid": testId = "et-datetime-picker",
}: EtDateTimePickerProps) {
  const stackFields = layout === "column" || dateDisplay === "inline"
  const dateId = useId()
  const hourId = useId()
  const minuteId = useId()
  const monthId = useId()
  const yearId = useId()
  const timeLabelId = useId()
  const validValue = toValidDate(value)
  const valueMs = validValue?.getTime() ?? null

  const etToday = parseEtDate(formatEtDate(new Date())) ?? new Date()
  const minMonth = new Date(etToday.getFullYear(), etToday.getMonth(), 1)
  const maxMonth = new Date(END_YEAR, 11, 1)
  const yearOptions = Array.from(
    { length: END_YEAR - etToday.getFullYear() + 1 },
    (_, index) => String(etToday.getFullYear() + index)
  )

  const [dateOpen, setDateOpen] = useState(false)
  const [draft, setDraft] = useState<{ date: string; time: string } | null>(
    null
  )
  const [draftForMs, setDraftForMs] = useState<number | null>(valueMs)
  const [error, setError] = useState<string | null>(null)
  const [ambiguous, setAmbiguous] = useState<AmbiguousChoice | null>(null)
  const [displayMonth, setDisplayMonth] = useState<Date>(() =>
    selectedMonthFromValue(validValue, etToday)
  )

  // Drop stale draft when the controlled UTC value changes (React prop→state sync).
  if (draftForMs !== valueMs) {
    setDraftForMs(valueMs)
    setDraft(null)
    setDisplayMonth(selectedMonthFromValue(validValue, etToday))
  }

  const dateValue = draft?.date ?? (validValue ? formatEtDate(validValue) : "")
  const timeValue = draft?.time ?? (validValue ? formatEtTime(validValue) : "")
  const selectedDate = parseEtDate(dateValue)
  const [hourValue, minuteValue] = (timeValue || ":").split(":")
  const hour = hourValue || ""
  const minute = minuteValue || ""
  const pastDateMatcher = disablePastDates ? { before: etToday } : undefined
  const calendarStartMonth = disablePastDates ? minMonth : new Date(2020, 0)

  function applyWall(nextDate: string, nextTime: string) {
    if (disablePastDates) {
      const next = parseEtDate(nextDate)
      if (next && next < etToday) {
        setError("Choose today or a future Eastern date.")
        return
      }
    }

    setDraft({ date: nextDate, time: nextTime })
    setError(null)

    const wall = parseWall(nextDate, nextTime)
    if (!wall) {
      return
    }

    const result = resolveEtWallTime(wall)
    if (result.status === "nonexistent") {
      setError(
        "That time does not exist in Eastern Time (spring forward). Choose another time."
      )
      return
    }
    if (result.status === "ambiguous") {
      setAmbiguous({ earlier: result.earlier, later: result.later })
      return
    }
    onChange(result.utc)
  }

  function chooseAmbiguous(instant: Date) {
    setAmbiguous(null)
    setError(null)
    onChange(instant)
  }

  function updateTimePart(nextHour: string, nextMinute: string) {
    if (!nextHour || !nextMinute) {
      setDraft({
        date: dateValue,
        time: nextHour || nextMinute ? `${nextHour}:${nextMinute}` : "",
      })
      return
    }
    applyWall(dateValue, `${nextHour}:${nextMinute}`)
  }

  function setCalendarMonth(next: Date) {
    const clamped =
      next < calendarStartMonth
        ? calendarStartMonth
        : next > maxMonth
          ? maxMonth
          : next
    setDisplayMonth(new Date(clamped.getFullYear(), clamped.getMonth(), 1))
  }

  const availableMonths =
    disablePastDates && displayMonth.getFullYear() === etToday.getFullYear()
      ? MONTH_OPTIONS.filter(
          (option) => Number(option.value) >= etToday.getMonth()
        )
      : MONTH_OPTIONS

  const fieldLabelClass = "block text-sm font-medium leading-none text-fg"
  const controlClass =
    "h-12 rounded-lg border border-border-strong bg-surface text-[15px] leading-none shadow-none"
  const headerSelectTriggerClass =
    "flex h-9 min-w-[4.75rem] items-center justify-between gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-[13px] font-medium leading-none text-fg shadow-none outline-none transition-colors hover:bg-surface-2 focus-visible:shadow-[0_0_0_3px_var(--ring)] data-[size=default]:h-9 data-[size=sm]:h-9 data-[size=sm]:rounded-lg"
  const headerTimeSelectTriggerClass = cn(
    headerSelectTriggerClass,
    "min-w-[4.25rem] tabular-nums"
  )
  const headerSelectContentClass =
    "z-[60] max-h-80 w-[9.5rem] min-w-[9.5rem] overflow-x-hidden overflow-y-auto rounded-xl border border-border bg-surface p-1.5 text-fg shadow-lg"
  const headerSelectItemClass =
    "min-h-10 cursor-pointer rounded-lg px-3.5 py-2.5 text-[14px] leading-none text-fg outline-none focus:bg-surface-2 focus:text-fg data-[highlighted]:bg-surface-2"

  function renderHeaderSelect({
    id,
    value,
    label,
    options,
    onChange,
    triggerClassName,
    contentClassName,
    testIdSuffix,
    ariaLabel,
  }: {
    id: string
    value: string
    label?: string
    options: ReadonlyArray<{ value: string; label: string }>
    onChange: (value: string) => void
    triggerClassName?: string
    contentClassName?: string
    testIdSuffix: string
    ariaLabel: string
  }) {
    return (
      <Select
        value={value || undefined}
        disabled={disabled}
        items={options.map((option) => ({
          value: option.value,
          label: option.label,
        }))}
        onValueChange={(next) => {
          if (next == null) {
            return
          }
          onChange(next)
        }}
      >
        <SelectTrigger
          id={id}
          size="default"
          className={triggerClassName ?? headerSelectTriggerClass}
          data-testid={`${testId}-${testIdSuffix}`}
          aria-label={ariaLabel}
        >
          <SelectValue placeholder={ariaLabel}>{label}</SelectValue>
        </SelectTrigger>
        <SelectContent
          align="end"
          side="bottom"
          sideOffset={8}
          alignItemWithTrigger={false}
          className={cn(headerSelectContentClass, contentClassName)}
        >
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              className={headerSelectItemClass}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  const monthYearControls = (
    <>
      {renderHeaderSelect({
        id: monthId,
        value: String(displayMonth.getMonth()),
        label:
          MONTH_OPTIONS.find(
            (option) => option.value === String(displayMonth.getMonth())
          )?.label ?? "Month",
        options: availableMonths.map((option) => ({
          value: option.value,
          label: option.label,
        })),
        onChange: (next) => {
          setCalendarMonth(
            new Date(displayMonth.getFullYear(), Number(next), 1)
          )
        },
        testIdSuffix: "month",
        ariaLabel: "Month",
      })}
      {renderHeaderSelect({
        id: yearId,
        value: String(displayMonth.getFullYear()),
        label: String(displayMonth.getFullYear()),
        options: (disablePastDates
          ? yearOptions
          : Array.from({ length: END_YEAR - 2020 + 1 }, (_, index) =>
              String(2020 + index)
            )
        ).map((year) => ({ value: year, label: year })),
        onChange: (next) => {
          const year = Number(next)
          const month =
            disablePastDates &&
            year === etToday.getFullYear() &&
            displayMonth.getMonth() < etToday.getMonth()
              ? etToday.getMonth()
              : displayMonth.getMonth()
          setCalendarMonth(new Date(year, month, 1))
        },
        testIdSuffix: "year",
        ariaLabel: "Year",
      })}
    </>
  )

  const timeControls = (
    <>
      {renderHeaderSelect({
        id: hourId,
        value: hour,
        label: hour || undefined,
        options: HOURS.map((option) => ({ value: option, label: option })),
        onChange: (next) => updateTimePart(next, minute || "00"),
        triggerClassName: headerTimeSelectTriggerClass,
        contentClassName: "w-[7rem] min-w-[7rem]",
        testIdSuffix: "hour",
        ariaLabel: "Hour (ET)",
      })}
      <span
        className="shrink-0 self-center text-[13px] leading-none font-medium text-fg-muted"
        aria-hidden
      >
        :
      </span>
      {renderHeaderSelect({
        id: minuteId,
        value: minute,
        label: minute || undefined,
        options: MINUTES.map((option) => ({ value: option, label: option })),
        onChange: (next) => updateTimePart(hour || "00", next),
        triggerClassName: headerTimeSelectTriggerClass,
        contentClassName: "w-[7rem] min-w-[7rem]",
        testIdSuffix: "minute",
        ariaLabel: "Minute (ET)",
      })}
    </>
  )

  const calendar = (
    <Calendar
      mode="single"
      captionLayout="label"
      month={displayMonth}
      onMonthChange={setCalendarMonth}
      selected={selectedDate}
      today={etToday}
      disabled={pastDateMatcher}
      onSelect={(date) => {
        if (!date) {
          return
        }
        applyWall(toEtDateString(date), timeValue)
        setDateOpen(false)
      }}
      startMonth={calendarStartMonth}
      endMonth={maxMonth}
      className={
        dateDisplay === "inline"
          ? "w-full bg-transparent p-0 [--cell-size:2.75rem]"
          : undefined
      }
      classNames={
        dateDisplay === "inline"
          ? {
              root: "w-full",
              months: "relative flex w-full flex-col gap-3",
              month: "flex w-full flex-col gap-3",
              month_caption: "hidden",
              nav: "hidden",
              weekdays: "flex w-full",
              weekday:
                "flex-1 rounded-md pb-2 text-[0.8rem] font-medium text-muted-foreground select-none",
              week: "mt-1 flex w-full",
              day: "group/day relative aspect-square h-full w-full rounded-md p-1 text-center select-none",
              today: "bg-transparent",
            }
          : undefined
      }
    />
  )

  return (
    <div className={cn("space-y-4", className)} data-testid={testId}>
      {dateDisplay === "inline" ? (
        <div
          className={cn(
            "flex w-full flex-col gap-4",
            disabled && "pointer-events-none opacity-50"
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              {title ? (
                <h2
                  id={titleId}
                  className="text-base font-semibold tracking-tight text-fg"
                >
                  {title}
                </h2>
              ) : (
                <span id={dateId} className={fieldLabelClass}>
                  {dateLabel}
                </span>
              )}
            </div>
            <div
              className="flex flex-wrap items-center justify-end gap-2"
              data-testid={`${testId}-date`}
            >
              {monthYearControls}
              <div
                role="group"
                aria-label={timeLabel}
                aria-labelledby={title ? undefined : timeLabelId}
                className="flex items-center gap-2"
              >
                {timeControls}
              </div>
            </div>
          </div>
          {calendar}
        </div>
      ) : (
        <div
          className={cn(
            "flex flex-col gap-4",
            !stackFields && "sm:flex-row sm:flex-wrap sm:items-start"
          )}
        >
          <div className="flex w-fit max-w-full flex-col gap-2">
            <label htmlFor={dateId} className={fieldLabelClass}>
              {dateLabel}
            </label>
            <Popover open={dateOpen} onOpenChange={setDateOpen} modal={false}>
              <PopoverTrigger
                render={
                  <Button
                    id={dateId}
                    type="button"
                    variant="outline"
                    disabled={disabled}
                    data-empty={!selectedDate}
                    data-testid={`${testId}-date`}
                    className={cn(
                      controlClass,
                      "w-[12.5rem] justify-start gap-2 px-3.5 font-normal text-fg data-[empty=true]:text-fg-muted"
                    )}
                  />
                }
              >
                <CalendarIcon
                  className="size-4 shrink-0 text-fg-muted"
                  strokeWidth={1.75}
                />
                {selectedDate ? formatEtDateLabel(dateValue) : "Pick a date"}
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-auto overflow-visible p-0"
              >
                <Calendar
                  mode="single"
                  captionLayout="dropdown"
                  month={displayMonth}
                  onMonthChange={setCalendarMonth}
                  selected={selectedDate}
                  today={etToday}
                  disabled={pastDateMatcher}
                  onSelect={(date) => {
                    if (!date) {
                      return
                    }
                    applyWall(toEtDateString(date), timeValue)
                    setDateOpen(false)
                  }}
                  startMonth={calendarStartMonth}
                  endMonth={maxMonth}
                />
              </PopoverContent>
            </Popover>
          </div>

          <div className="flex w-fit max-w-full flex-col gap-2">
            <span id={timeLabelId} className={fieldLabelClass}>
              {timeLabel}
            </span>
            <div
              role="group"
              aria-labelledby={timeLabelId}
              className={cn(
                "flex items-center gap-2",
                disabled && "pointer-events-none opacity-50"
              )}
            >
              {timeControls}
            </div>
          </div>
        </div>
      )}

      {error ? (
        <p
          className="text-sm text-err"
          role="alert"
          data-testid={`${testId}-error`}
        >
          {error}
        </p>
      ) : null}

      {showUtcPreview && validValue && !error ? (
        <p className="text-sm text-fg-muted">
          UTC for API:{" "}
          <span className="font-mono text-caption text-fg">
            {validValue.toISOString()}
          </span>
        </p>
      ) : null}

      <AlertDialog
        open={ambiguous != null}
        onOpenChange={(open) => {
          if (!open) {
            setAmbiguous(null)
          }
        }}
      >
        <AlertDialogContent
          className="max-w-[560px] gap-6 p-6 data-[size=default]:max-w-[560px] sm:max-w-[560px] data-[size=default]:sm:max-w-[560px]"
          size="default"
          data-testid={`${testId}-ambiguous`}
        >
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="text-h3 font-semibold text-fg">
              Ambiguous Eastern time
            </AlertDialogTitle>
            <AlertDialogDescription className="text-body text-fg-muted">
              That local time happens twice when clocks fall back. Choose which
              occurrence to use.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {ambiguous ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <AlertDialogAction
                className="justify-start"
                onClick={() => chooseAmbiguous(ambiguous.earlier)}
                data-testid={`${testId}-ambiguous-earlier`}
              >
                {formatEtDateTime(ambiguous.earlier)}
              </AlertDialogAction>
              <AlertDialogAction
                className="justify-start"
                variant="outline"
                onClick={() => chooseAmbiguous(ambiguous.later)}
                data-testid={`${testId}-ambiguous-later`}
              >
                {formatEtDateTime(ambiguous.later)}
              </AlertDialogAction>
            </div>
          ) : null}

          <AlertDialogFooter className="border-border bg-surface-2 sm:justify-end">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
