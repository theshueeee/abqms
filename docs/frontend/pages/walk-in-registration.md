# Walk-In Registration

## Design reference

- Source: `apps/web/artifacts/walkin-registration-ui.png` (staff UI screenshot, 652 × 524)
- Mobile reference: none supplied; use a stacked responsive layout

## Application mapping

- Route: `/staff/walk-ins`
- Role: Admin
- Owning feature: F-07
- Entry: authenticated admin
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
  client after the request; fill the detected ID number, name, date of birth, gender, nationality and home address, and allow staff verification.
- A note under the upload box recommends taking the picture with a phone. Scanning works for MyKad (IC) only, as the
  upload and camera labels say; passport and matric card details are entered manually.
- **Scan IC with camera** opens a window with the live camera and a card-shaped frame: take the photo, check it, then
  use or retake it. A blurry photo shows a warning. Cameras need HTTPS or localhost; otherwise the window says to
  upload instead (`FR-WALKIN-24`).
- OCR error/no match: keep manual entry available and explain that the ID details must be entered.
- Validation/error: show API errors, including the AM-mode rejection, without clearing the form. `Invalid request` is
  shown as a message asking staff to fill in all the details properly (`FR-WALKIN-26`).
- **Year of Study** is an optional Year 1 to Year 6 dropdown (`FR-WALKIN-25`).
- Success: show the queue number returned by `/api/walkin/register`.
- Permission: redirect unauthenticated users to `/login` and non-staff users to the patient portal;
  the API remains responsible for authorization.

## Integration

- `GET /api/auth/me`
- `GET /api/doctors`
- `GET /api/timeblocks` (marks doctors who are away)
- `GET /api/appointment-types`
- `POST /api/walkin/ocr` (multipart field `image`)
- `POST /api/walkin/register`
- Use the existing cookie-based API client; do not import API or Prisma code into the web app.
- Submit the expanded registration payload, including patient demographics, separate home/office
  and mobile phones, next-of-kin details, and optional UM student information. Keep the existing
  API-supported legacy request behavior for other clients.
- `GET /api/rooms`; doctors and rooms are the admin-managed lists in `api/clinic-resources.md`.

## Accessibility

- Associate labels with inputs, mark required fields, expose feedback with status/alert roles, and
  retain visible keyboard focus.
- Keep actions usable at narrow viewports and while OCR or registration is in progress.

## Doctor and room selectors (`F-17`)

Walk-in registration has a required visiting-room selector next to the doctor selector (`FR-WALKIN-15`, `FR-WALKIN-16`).

- A **Visiting Room** select sits in the visit/queue card, beside **Doctor**. Both are required and
  chosen independently; neither pre-fills the other.
- Loading also fetches `GET /api/rooms`; doctors come from `GET /api/doctors`, which returns
  only admin-managed doctors (`api/clinic-resources.md`).
- Empty list: disable submit and say which list is empty and to ask an administrator to add one.
- Send `doctor_id` and `room_id` in `POST /api/walkin/register`.
- A doctor or room refused by the API (for example deleted since the page loaded) shows the API error
  and reloads the lists without clearing the rest of the form.
- Staff keep the same layout: one extra select, stacked on mobile.

## Doctor time off (`F-11`)

- A doctor with time off covering the current time is listed as "<name> (away)" and cannot be selected
  (`FR-WALKIN-19`).
- If time off cannot be loaded, the form works without the marker and the API still refuses.
- After a `409` the form reloads time off and clears the doctor if they are now away.
