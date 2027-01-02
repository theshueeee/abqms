"use client";

import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { formatClinicTime } from "@/lib/datetime";
import {
  gridSpan,
  initials,
  SLOT_TIMES,
  slotLabel,
  statusLabels,
} from "@/lib/schedule";
import type { ScheduleAppointment, ScheduleBlock, ScheduleDoctor } from "@/lib/schedule";

export type CellRef = { doctorId: string; time: string };
export type GridItem =
  | { kind: "appointment"; appointment: ScheduleAppointment }
  | { kind: "block"; block: ScheduleBlock };
type PlacedItem = { item: GridItem; span: { column: number; span: number } };
type Segment =
  | { kind: "empty"; column: number }
  | { kind: "items"; column: number; span: number; items: PlacedItem[] };

/**
 * Splits a doctor's afternoon into runs of columns: an empty slot, or a run covered by one or more cards and
 * blocks. Overlapping items (a checked-in visit under later time off, say) share one run;
 * each keeps its own columns so the table can draw it at its real length.
 */
function segments(date: string, doctor: ScheduleDoctor): Segment[] {
  const placed = [
    ...doctor.appointments.map((appointment) => ({
      item: { kind: "appointment", appointment } as GridItem,
      span: gridSpan(date, appointment.scheduled_datetime, appointment.end_datetime),
    })),
    ...doctor.blocks.map((block) => ({
      item: { kind: "block", block } as GridItem,
      span: gridSpan(date, block.start_datetime, block.end_datetime),
    })),
  ]
    .filter((entry): entry is PlacedItem => entry.span !== null)
    .sort((a, b) => a.span.column - b.span.column);

  const result: Segment[] = [];
  let column = 0;
  let index = 0;
  while (column < SLOT_TIMES.length) {
    if (index < placed.length && placed[index].span.column <= column) {
      const start = placed[index].span.column;
      let end = start + placed[index].span.span;
      const items = [placed[index]];
      index += 1;
      while (index < placed.length && placed[index].span.column < end) {
        end = Math.max(end, placed[index].span.column + placed[index].span.span);
        items.push(placed[index]);
        index += 1;
      }
      end = Math.min(end, SLOT_TIMES.length);
      result.push({ kind: "items", column: start, span: end - start, items });
      column = end;
    } else {
      result.push({ kind: "empty", column });
      column += 1;
    }
  }
  return result;
}

function timeRange(start: string, end: string): string {
  return `${formatClinicTime(start)} – ${formatClinicTime(end)}`;
}

const chipClass: Record<ScheduleAppointment["status"], string> = {
  pending: "bg-amber-100 text-amber-800",
  confirmed: "bg-teal-100 text-teal-800",
  checked_in: "bg-sky-100 text-sky-800",
  completed: "bg-slate-200 text-slate-700",
  no_show: "bg-rose-100 text-rose-700",
};

function ItemButton({
  item,
  doctorName,
  onOpen,
}: {
  item: GridItem;
  doctorName: string;
  onOpen: (item: GridItem, opener: HTMLElement) => void;
}) {
  if (item.kind === "block") {
    const { block } = item;
    const range = timeRange(block.start_datetime, block.end_datetime);
    return (
      <button
        type="button"
        data-cy="block-bar"
        aria-label={`Time off: ${block.block_reason}, ${doctorName}, ${range}`}
        onClick={(event) => onOpen(item, event.currentTarget)}
        className="flex min-h-14 w-full flex-1 items-center justify-center rounded-lg bg-[repeating-linear-gradient(135deg,#e2e8f0_0,#e2e8f0_8px,#f1f5f9_8px,#f1f5f9_16px)] px-2 text-center text-xs font-bold text-slate-600 hover:ring-2 hover:ring-slate-300 [overflow-wrap:anywhere]"
      >
        {block.block_reason}
      </button>
    );
  }
  const { appointment } = item;
  const range = timeRange(appointment.scheduled_datetime, appointment.end_datetime);
  const muted = appointment.status === "completed" || appointment.status === "no_show";
  return (
    <button
      type="button"
      data-cy="appointment-card"
      aria-label={`${appointment.is_follow_up ? "Follow-up: " : ""}${appointment.patient.full_name}, ${appointment.appointment_type.appointment_type}, ${doctorName}, ${range}, ${statusLabels[appointment.status]}`}
      onClick={(event) => onOpen(item, event.currentTarget)}
      className={`flex w-full min-w-0 flex-1 flex-col items-start gap-0.5 rounded-lg border-l-4 px-2.5 py-2 text-left text-xs shadow-sm transition hover:shadow-md ${
        muted ? "border-slate-300 bg-slate-50 text-slate-500" : "border-teal-700 bg-white text-slate-800"
      }`}
    >
      <span className="flex flex-wrap gap-1">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${chipClass[appointment.status]}`}>
          {statusLabels[appointment.status]}
        </span>
        {appointment.is_follow_up ? (
          <span data-cy="follow-up-tag" className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-800">
            Follow-up
          </span>
        ) : null}
      </span>
      <span className="w-full truncate text-sm font-black">{appointment.patient.full_name}</span>
      <span className="w-full truncate">{appointment.appointment_type.appointment_type}</span>
      <span className="mt-auto text-[11px] text-slate-500">{range}</span>
    </button>
  );
}

function CellMenu({
  label,
  onBook,
  onBlock,
  onClose,
}: {
  label: string;
  onBook: () => void;
  onBlock: () => void;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    function onPointer(event: MouseEvent) {
      if (menu.current && !menu.current.parentElement?.contains(event.target as Node)) onClose();
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [onClose]);

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  }

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="absolute left-1/2 top-full z-20 mt-1 w-44 -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
    >
      <button type="button" role="menuitem" onClick={onBook} className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-teal-50">
        Book appointment
      </button>
      <button type="button" role="menuitem" onClick={onBlock} className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-slate-100">
        Block time
      </button>
    </div>
  );
}

export type GridProps = {
  date: string;
  doctors: ScheduleDoctor[];
  /** Whether a slot can still be booked or blocked (future, and not on a past date). */
  isOpenSlot: (time: string) => boolean;
  menu: CellRef | null;
  onMenu: (cell: CellRef | null, opener?: HTMLElement) => void;
  onBook: (cell: CellRef) => void;
  onBlock: (cell: CellRef) => void;
  onOpenItem: (item: GridItem, doctor: ScheduleDoctor, opener: HTMLElement) => void;
};

function EmptySlot({
  doctor,
  time,
  props,
  className,
}: {
  doctor: ScheduleDoctor;
  time: string;
  props: GridProps;
  className: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  if (!props.isOpenSlot(time)) return null;
  const cell = { doctorId: doctor.doctor_id, time };
  const open = props.menu?.doctorId === doctor.doctor_id && props.menu.time === time;
  const label = `Book or block ${doctor.full_name}, ${slotLabel(time)}`;
  return (
    <div className="relative h-full">
      <button
        ref={trigger}
        type="button"
        data-cy="open-slot"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => props.onMenu(open ? null : cell, event.currentTarget)}
        className={`group flex h-full w-full items-center justify-center rounded-lg text-lg font-bold text-teal-700 outline-none transition hover:bg-teal-50 focus-visible:bg-teal-50 focus-visible:ring-2 focus-visible:ring-teal-700 ${className}`}
      >
        <span aria-hidden="true" className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">+</span>
      </button>
      {open ? (
        <CellMenu
          label={label}
          onBook={() => props.onBook(cell)}
          onBlock={() => props.onBlock(cell)}
          onClose={() => {
            props.onMenu(null);
            trigger.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

function DoctorHeader({ doctor }: { doctor: ScheduleDoctor }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-100 text-xs font-black text-teal-800">
        {initials(doctor.full_name)}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-black text-slate-900">{doctor.full_name}</span>
        {doctor.status ? (
          <span data-cy="doctor-status" className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${doctor.status === "away" ? "bg-amber-500" : "bg-teal-600"}`} />
            {doctor.status === "away" ? "Away" : "Available"}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** Desktop and tablet: every doctor as a row, PM slots as columns. */
export function ScheduleTable(props: GridProps) {
  const { date, doctors } = props;
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-[0_8px_24px_rgba(24,33,31,0.04)]">
      <table className="w-full min-w-[960px] table-fixed border-collapse text-sm">
        <caption className="sr-only">Afternoon appointments and time off for each doctor</caption>
        <colgroup>
          <col className="w-52" />
          {SLOT_TIMES.map((time) => <col key={time} />)}
        </colgroup>
        <thead>
          <tr className="border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-500">
            <th scope="col" className="px-4 py-3 text-left">Practitioner</th>
            {SLOT_TIMES.map((time) => (
              <th key={time} scope="col" className="px-1 py-3 text-left font-bold normal-case">{slotLabel(time)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {doctors.map((doctor) => (
            <tr key={doctor.doctor_id} data-cy="schedule-row" data-doctor-id={doctor.doctor_id} className="border-b border-slate-100 last:border-0">
              <th scope="row" className="px-4 py-2 text-left align-middle font-normal">
                <DoctorHeader doctor={doctor} />
              </th>
              {segments(date, doctor).map((segment) => (
                <td
                  key={segment.column}
                  colSpan={segment.kind === "items" ? segment.span : undefined}
                  data-column={segment.column}
                  className={`h-24 p-1 align-top ${
                    SLOT_TIMES[segment.column].endsWith(":00") ? "border-l border-slate-200" : "border-l border-dashed border-slate-200"
                  }`}
                >
                  {segment.kind === "empty" ? (
                    <EmptySlot doctor={doctor} time={SLOT_TIMES[segment.column]} props={props} className="min-h-[5.5rem]" />
                  ) : (
                    // The column gap equals the cell's side padding, so items line up with the table's own columns.
                    <div
                      className="grid h-full grid-flow-row-dense gap-x-2 gap-y-1"
                      style={{ gridTemplateColumns: `repeat(${segment.span}, minmax(0, 1fr))` }}
                    >
                      {segment.items.map(({ item, span }) => (
                        <div
                          key={item.kind === "block" ? item.block.block_id : item.appointment.appointment_id}
                          className="flex min-w-0"
                          style={{ gridColumn: `${span.column - segment.column + 1} / span ${span.span}` }}
                        >
                          <ItemButton
                            item={item}
                            doctorName={doctor.full_name}
                            onOpen={(chosen, opener) => props.onOpenItem(chosen, doctor, opener)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phones: one doctor's afternoon as a vertical list of 30-minute rows. */
export function ScheduleList(props: GridProps & { doctor: ScheduleDoctor }) {
  const { date, doctor } = props;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3">
      <DoctorHeader doctor={doctor} />
      <ol className="mt-3 divide-y divide-slate-100" aria-label={`${doctor.full_name}'s afternoon`}>
        {segments(date, doctor).map((segment) => {
          const start = SLOT_TIMES[segment.column];
          return (
            <li
              key={segment.column}
              data-cy="mobile-slot"
              className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 py-1.5"
              style={{ minHeight: `${(segment.kind === "items" ? segment.span : 1) * 3.5}rem` }}
            >
              <span className="pt-2 text-xs font-semibold text-slate-500">{slotLabel(start)}</span>
              {segment.kind === "empty" ? (
                <EmptySlot doctor={doctor} time={start} props={props} className="min-h-12 border border-dashed border-slate-200" />
              ) : (
                <div className="flex min-w-0 flex-col gap-1">
                  {segment.items.map(({ item }) => (
                    <ItemButton
                      key={item.kind === "block" ? item.block.block_id : item.appointment.appointment_id}
                      item={item}
                      doctorName={doctor.full_name}
                      onOpen={(chosen, opener) => props.onOpenItem(chosen, doctor, opener)}
                    />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

