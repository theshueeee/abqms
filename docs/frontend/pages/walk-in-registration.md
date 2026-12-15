# Walk-In Registration

## Design reference

- Source: `apps/web/artifacts/walkin-registration-ui.png` (staff UI screenshot, 652 × 524)
- Mobile reference: none supplied; use a stacked responsive layout

## Application mapping

- Route: `/staff/walk-ins`
- Role: Dental Assistant or Admin
- Owning feature: F-07
- Entry: authenticated staff member
- Success: show the issued queue number; staff may register another patient

## Layout and components

- Desktop: staff navigation rail; page title and breadcrumb; identity verification and patient
  registration cards side by side; contact/address and next-of-kin cards below; visit/queue
  selection card at the end.
- Mobile: compact header, cards stacked in a single column, full-width actions.
- Reuse Tailwind utility styles and the existing teal/green palette.
- The screenshot informs the layout only. Collect the patient registration/demographic fields,
  contact/address details, next-of-kin details, and optional UM student details supported by the
  expanded API. Do not add payment, printing, or emergency-entry UI.
- Do not add Patient Category or photo upload in this phase.

## States and behavior

- Loading: verify the current actor and load active doctor and appointment-type options.
- Default: manual entry is ready. Require ID type/number, patient name and date of birth; gender,
  home address/state, both phone fields, next-of-kin name/contact, doctor, and appointment type.
- Require Registration No unless Auto RN is selected.
- Auto RN checked: the API generates the registration number; otherwise staff enters it.
- Use Parent ID Number marks the submitted identity as the parent's ID; returning-patient matching
  uses that flag with the submitted ID number.
- Derive age from date of birth. Registration Date defaults to the current clinic-local date.
- OCR: accept JPG/PNG up to 5 MB; send the image to `/api/walkin/ocr` without retaining it in the
  client after the request; fill a detected ID number and allow staff verification.
- OCR error/no match: keep manual entry available and explain that the ID details must be entered.
- Validation/error: show API errors, including the AM-mode rejection, without clearing the form.
- Success: show the queue number returned by `/api/walkin/register`.
- Permission: redirect unauthenticated users to `/login` and non-staff users to the patient portal;
  the API remains responsible for authorization.

## Integration

- `GET /api/auth/me`
- `GET /api/doctors`
- `GET /api/appointment-types`
- `POST /api/walkin/ocr` (multipart field `image`)
- `POST /api/walkin/register`
- Use the existing cookie-based API client; do not import API or Prisma code into the web app.
- Submit the expanded registration payload, including patient demographics, separate home/office
  and mobile phones, next-of-kin details, and optional UM student information. Keep the existing
  API-supported legacy request behavior for other clients.
- The current `/api/doctors` source is the selection source; the underlying doctor/`Staff` model
  remains an existing `OQ-02` constraint until `F-17` ships (see the planned change below).

## Accessibility

- Associate labels with inputs, mark required fields, expose feedback with status/alert roles, and
  retain visible keyboard focus.
- Keep actions usable at narrow viewports and while OCR or registration is in progress.

## Planned change (`F-17`)

Not built. Walk-in registration gains a required visiting-room selector next to the existing doctor
selector (`FR-WALKIN-15`, `FR-WALKIN-16`).

- Add a **Visiting room** select in the visit/queue card, beside **Doctor**. Both are required and
  chosen independently; neither pre-fills the other.
- Loading also fetches `GET /api/rooms`; doctors come from `GET /api/doctors`, which will return
  only admin-managed doctors (`api/clinic-resources.md`).
- Empty list: disable submit and explain that an admin must add a doctor or room in Settings.
- Send `doctor_id` and `room_id` in `POST /api/walkin/register`.
- A doctor or room refused by the API (for example deleted since the page loaded) shows the API error
  and reloads the lists without clearing the rest of the form.
- Staff keep the same layout: one extra select, stacked on mobile.
