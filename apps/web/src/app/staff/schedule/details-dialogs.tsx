"use client";

import { describeTimeOff } from "@/lib/time-off";
import { formatClinicTime } from "@/lib/datetime";
import { statusLabels } from "@/lib/schedule";
import type { ScheduleAppointment, ScheduleBlock } from "@/lib/schedule";
import { dangerButtonClass, primaryButtonClass, secondaryButtonClass, SettingsDialog } from "../settings/settings-dialog";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2 py-1.5">
      <dt className="font-semibold text-slate-500">{label}</dt>
      <dd className="text-slate-900 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kuala_Lumpur", weekday: "short", day: "numeric", month: "short", year: "numeric",
});

/** Read only: the calendar does not reschedule, cancel or check in (F-18 out of scope). */
export function AppointmentDetails({
  appointment,
  doctorName,
  onClose,
  onFollowUp,
  returnFocus,
}: {
  appointment: ScheduleAppointment;
  doctorName: string;
  onClose: () => void;
  /** F-16: offered for a completed visit. */
  onFollowUp: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  return (
    <SettingsDialog title="Appointment" busy={false} onClose={onClose} returnFocus={returnFocus}>
      <dl className="divide-y divide-slate-100 text-sm" data-cy="appointment-details">
        <Row label="Patient" value={appointment.patient.full_name} />
        <Row label="Email" value={appointment.patient.email} />
        <Row label="Phone" value={appointment.patient.phone_number} />
        <Row label="Service" value={appointment.appointment_type.appointment_type} />
        <Row label="Status" value={statusLabels[appointment.status]} />
        <Row
          label="Time"
          value={`${dayFormat.format(new Date(appointment.scheduled_datetime))}, ${formatClinicTime(appointment.scheduled_datetime)} – ${formatClinicTime(appointment.end_datetime)}`}
        />
        <Row label="Doctor" value={doctorName} />
        {appointment.parent ? (
          <Row
            label="Follow-up to"
            value={`${dayFormat.format(new Date(appointment.parent.scheduled_datetime))}, ${formatClinicTime(appointment.parent.scheduled_datetime)} visit`}
          />
        ) : null}
      </dl>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} className={secondaryButtonClass}>Close</button>
        {appointment.status === "completed" ? (
          <button type="button" onClick={onFollowUp} className={primaryButtonClass}>Book follow-up</button>
        ) : null}
      </div>
    </SettingsDialog>
  );
}

export function BlockDetails({
  block,
  doctorName,
  onClose,
  onRemove,
  returnFocus,
}: {
  block: ScheduleBlock;
  doctorName: string;
  onClose: () => void;
  /** Opens the F-11 removal confirmation. */
  onRemove: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  return (
    <SettingsDialog title="Time off" busy={false} onClose={onClose} returnFocus={returnFocus}>
      <dl className="divide-y divide-slate-100 text-sm" data-cy="block-details">
        <Row label="Doctor" value={doctorName} />
        <Row label="When" value={describeTimeOff(block)} />
        <Row label="Reason" value={block.block_reason} />
        <Row label="Notes" value={block.notes || "None"} />
      </dl>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} className={secondaryButtonClass}>Close</button>
        <button type="button" onClick={onRemove} className={dangerButtonClass}>Remove</button>
      </div>
    </SettingsDialog>
  );
}
