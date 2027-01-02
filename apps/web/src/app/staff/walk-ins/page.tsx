"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { ageFromDateOfBirth, consentBody, emptyConsent, isMinor } from "@/lib/privacy";
import { isAway, listTimeOff } from "@/lib/time-off";
import type { TimeOff } from "@/lib/time-off";
import {
  listWalkinAppointmentTypes,
  listWalkinDoctors,
  listWalkinRooms,
  readWalkinIdImage,
  registerWalkin,
  WalkinAppointmentType,
  WalkinDoctor,
  WalkinRoom,
  WalkinRegistrationResult,
} from "@/lib/walkin";
import { ConsentFields } from "../../consent-fields";
import { StaffNavigation } from "../staff-navigation";
import { CameraDialog } from "./camera-dialog";

const yearOfStudyOptions = [1, 2, 3, 4, 5, 6].map((year) => ({ value: String(year), label: `Year ${year}` }));

/** The API answers a field it cannot accept with a bare "Invalid request", which tells staff nothing. */
function registrationErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Unable to register this walk-in.";
  return error.message === "Invalid request"
    ? "Some information is missing or incorrect. Please fill in all the details properly and try again."
    : error.message;
}

type WalkinIdType = "ic" | "matric" | "passport";

type WalkinPatientDetails = {
  registrationNo: string;
  registrationDate: string;
  autoRn: boolean;
  useParentIdNumber: boolean;
  isExternalPatient: boolean;
  title: string;
  gender: string;
  nationality: string;
  referredBy: string;
  homeAddress: string;
  homePostcode: string;
  homeCity: string;
  homeState: string;
  homeOfficePhone: string;
  mobilePhone: string;
  email: string;
  nextOfKinName: string;
  nextOfKinRelationship: string;
  nextOfKinContact: string;
  nextOfKinEmail: string;
  nextOfKinAddress: string;
  matricNo: string;
  yearOfStudy: string;
  faculty: string;
};

function emptyWalkinPatientDetails(): WalkinPatientDetails {
  return {
    registrationNo: "",
    registrationDate: "",
    autoRn: false,
    useParentIdNumber: false,
    isExternalPatient: false,
    title: "",
    gender: "",
    nationality: "",
    referredBy: "",
    homeAddress: "",
    homePostcode: "",
    homeCity: "",
    homeState: "",
    homeOfficePhone: "",
    mobilePhone: "",
    email: "",
    nextOfKinName: "",
    nextOfKinRelationship: "",
    nextOfKinContact: "",
    nextOfKinEmail: "",
    nextOfKinAddress: "",
    matricNo: "",
    yearOfStudy: "",
    faculty: "",
  };
}

type TextFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange?: (value: string) => void;
  type?: string;
  required?: boolean;
  placeholder?: string;
  autoComplete?: string;
  maxLength?: number;
  disabled?: boolean;
  readOnly?: boolean;
};

function TextField({
  id,
  label,
  value,
  onChange,
  type = "text",
  required = false,
  placeholder,
  autoComplete,
  maxLength,
  disabled = false,
  readOnly = false,
}: TextFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-slate-700">
        {label} {required ? <span className="text-rose-600" aria-hidden="true">*</span> : null}
      </label>
      <input
        id={id}
        name={id}
        type={type}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        required={required}
        placeholder={placeholder}
        autoComplete={autoComplete}
        maxLength={maxLength}
        disabled={disabled}
        readOnly={readOnly}
        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 disabled:bg-slate-100"
      />
    </div>
  );
}

function CheckboxField({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700">
      <input
        id={id}
        name={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 rounded accent-teal-700"
      />
      <span>{label}</span>
    </label>
  );
}

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  required = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string; disabled?: boolean }>;
  required?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-slate-700">
        {label} {required ? <span className="text-rose-600" aria-hidden="true">*</span> : null}
      </label>
      <select
        id={id}
        name={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
      >
        <option value="">Select {label.toLowerCase()}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(24,33,31,0.04)] sm:p-6">
      <div className="border-b border-slate-200 pb-3">
        <h2 className="text-base font-black text-slate-900">{title}</h2>
        {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function QueueSuccess({
  registration,
  doctorName,
  roomName,
  onRegisterAnother,
}: {
  registration: WalkinRegistrationResult;
  doctorName: string;
  roomName: string;
  onRegisterAnother: () => void;
}) {
  return (
    <section
      role="status"
      aria-live="polite"
      className="mx-auto mt-8 max-w-xl rounded-2xl border border-emerald-200 bg-white p-7 text-center shadow-[0_18px_50px_rgba(24,33,31,0.08)] sm:p-10"
    >
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl font-black text-emerald-700">
        ✓
      </span>
      <h2 className="mt-5 text-2xl font-black text-slate-900">Walk-in registered</h2>
      <p className="mt-2 text-sm text-slate-600">The patient has been added to the waiting queue.</p>
      <div className="mt-6 rounded-xl bg-teal-50 px-5 py-4">
        <p className="text-xs font-bold uppercase tracking-wider text-teal-800">Queue number</p>
        <p className="mt-1 text-3xl font-black tracking-wide text-teal-900">{registration.queue_ticket.queue_number}</p>
        <p className="mt-2 text-sm text-teal-800">Assigned to {doctorName} in {roomName}</p>
      </div>
      <button
        type="button"
        onClick={onRegisterAnother}
        className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-teal-800 px-6 text-sm font-bold text-white transition hover:bg-teal-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
      >
        Register another patient
      </button>
      <a href="/staff/queue" className="mt-3 block text-sm font-bold text-teal-800 underline">
        View the queue
      </a>
    </section>
  );
}

const scannedPatientFields = ["gender", "nationality", "homeAddress", "homePostcode", "homeCity", "homeState"] as const;
type ScannedDetails = Record<"fullName" | "dateOfBirth" | (typeof scannedPatientFields)[number], string>;

const emptyScan: ScannedDetails = {
  fullName: "", dateOfBirth: "", gender: "", nationality: "", homeAddress: "", homePostcode: "", homeCity: "", homeState: "",
};

/** A detail the scan missed keeps what staff typed, but not what an earlier scan of another card filled in. */
function afterScan(current: string, scanned: string, previousScan: string): string {
  return scanned || (current === previousScan ? "" : current);
}

export default function WalkinRegistrationPage() {
  const [doctors, setDoctors] = useState<WalkinDoctor[]>([]);
  const [rooms, setRooms] = useState<WalkinRoom[]>([]);
  const [appointmentTypes, setAppointmentTypes] = useState<WalkinAppointmentType[]>([]);
  const [timeOff, setTimeOff] = useState<TimeOff[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [error, setError] = useState("");
  const [ocrMessage, setOcrMessage] = useState("");
  const [selectedFileName, setSelectedFileName] = useState("");
  const [ocrSucceeded, setOcrSucceeded] = useState(false);
  const [isCheckinVerified, setIsCheckinVerified] = useState(false);
  const [registration, setRegistration] = useState<WalkinRegistrationResult | null>(null);
  const [doctorId, setDoctorId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [appointmentTypeId, setAppointmentTypeId] = useState("");
  const [fullName, setFullName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [idType, setIdType] = useState<WalkinIdType>("ic");
  const [idNumber, setIdNumber] = useState("");
  const [patientDetails, setPatientDetails] = useState<WalkinPatientDetails>(emptyWalkinPatientDetails);
  const [consent, setConsent] = useState(emptyConsent);
  const minor = isMinor(dateOfBirth);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastScan = useRef<ScannedDetails>(emptyScan);

  function updatePatientDetails<K extends keyof WalkinPatientDetails>(
    field: K,
    value: WalkinPatientDetails[K],
  ) {
    setPatientDetails((current) => ({ ...current, [field]: value }));
  }

  useEffect(() => {
    let cancelled = false;
    async function loadPage() {
      try {
        const session = await apiRequest<{ user: { role?: string } }>("/auth/me", { method: "GET" });
        if (session.user.role !== "admin") {
          window.location.assign("/patient/dashboard");
          return;
        }
        const [doctorRows, roomRows, typeRows, timeOffRows] = await Promise.all([
          listWalkinDoctors(),
          listWalkinRooms(),
          listWalkinAppointmentTypes(),
          // Only used to mark doctors who are away; the API still decides, so the form works without it.
          listTimeOff().catch((): TimeOff[] => []),
        ]);
        if (!cancelled) {
          setTimeOff(timeOffRows);
          setDoctors(doctorRows);
          setRooms(roomRows);
          setAppointmentTypes(typeRows);
        }
      } catch (requestError) {
        if (cancelled) return;
        if (requestError instanceof ApiError && requestError.status === 401) {
          window.location.assign("/login");
          return;
        }
        setError(requestError instanceof ApiError ? requestError.message : "Unable to load registration options.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadPage();
    return () => {
      cancelled = true;
    };
  }, []);

  async function reloadClinicResources() {
    try {
      const [doctorRows, roomRows] = await Promise.all([listWalkinDoctors(), listWalkinRooms()]);
      setDoctors(doctorRows);
      setRooms(roomRows);
      setDoctorId((current) => (doctorRows.some((doctor) => doctor.doctor_id === current) ? current : ""));
      setRoomId((current) => (roomRows.some((room) => room.room_id === current) ? current : ""));
    } catch {
      // The registration error is already on screen; the current lists stay usable for a retry.
    }
  }

  async function reloadTimeOff() {
    try {
      const rows = await listTimeOff();
      setTimeOff(rows);
      setDoctorId((current) => (isAway(rows, current) ? "" : current));
    } catch {
      // As on page load, the form keeps working without the markers.
    }
  }

  function resetForm() {
    setRegistration(null);
    setError("");
    setOcrMessage("");
    setSelectedFileName("");
    setOcrSucceeded(false);
    setIsCheckinVerified(false);
    setDoctorId("");
    setRoomId("");
    setAppointmentTypeId("");
    setFullName("");
    setDateOfBirth("");
    setIdType("ic");
    setIdNumber("");
    setPatientDetails(emptyWalkinPatientDetails());
    setConsent(emptyConsent);
    lastScan.current = emptyScan;
    if (fileInput.current) fileInput.current.value = "";
  }

  async function handleFileChange(file?: File) {
    setError("");
    setOcrMessage("");
    setOcrSucceeded(false);
    setIsCheckinVerified(false);
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setSelectedFileName("");
      setError("Choose a JPG or PNG image. You can continue with manual entry.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setSelectedFileName("");
      setError("The image must be 5 MB or smaller. You can continue with manual entry.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setSelectedFileName(file.name);
    setOcrLoading(true);
    try {
      const result = await readWalkinIdImage(file);
      setIdType(result.parsed_fields.id_type);
      if (result.parsed_fields.id_number) {
        const fields = result.parsed_fields;
        const previous = lastScan.current;
        const scan: ScannedDetails = {
          fullName: fields.full_name ?? "",
          dateOfBirth: fields.date_of_birth ?? "",
          gender: fields.gender ?? "",
          nationality: fields.nationality ?? "",
          homeAddress: fields.home_address ?? "",
          homePostcode: fields.home_postcode ?? "",
          homeCity: fields.home_city ?? "",
          homeState: fields.home_state ?? "",
        };
        lastScan.current = scan;
        setIdNumber(result.parsed_fields.id_number);
        setFullName((current) => afterScan(current, scan.fullName, previous.fullName));
        setDateOfBirth((current) => afterScan(current, scan.dateOfBirth, previous.dateOfBirth));
        setPatientDetails((current) => {
          const updated = { ...current };
          for (const field of scannedPatientFields) {
            updated[field] = afterScan(current[field], scan[field], previous[field]);
          }
          return updated;
        });
        setOcrSucceeded(true);
        const missed = [
          !scan.fullName && "name",
          !scan.nationality && "nationality",
          !scan.homeAddress && "home address",
        ].filter(Boolean).join(", ");
        const unsure = [
          result.unsure_fields.includes("id_number") && "ID number",
          result.unsure_fields.includes("full_name") && "name",
          result.unsure_fields.includes("home_address") && "home address",
        ].filter(Boolean).join(", ");
        setOcrMessage(
          `ID number detected. Check every filled-in detail against the document before registering.${
            missed ? ` Couldn’t read: ${missed}. Enter manually.` : ""
          }${unsure ? ` Hard to read, so may be wrong: ${unsure}. Correct them, or scan a sharper photo.` : ""}`,
        );
      } else {
        setOcrMessage("We couldn’t find an IC number. Try a sharper photo, or enter the details manually. Only MyKad (IC) can be scanned.");
      }
    } catch (requestError) {
      setOcrMessage(
        requestError instanceof ApiError
          ? `${requestError.message} Enter the ID details manually to continue.`
          : "OCR is unavailable. Enter the ID details manually to continue.",
      );
    } finally {
      setOcrLoading(false);
      setSelectedFileName("");
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function submitRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const checkinMethod: "ocr" | "manual" = ocrSucceeded ? "ocr" : "manual";
      const registrationFields = {
        doctor_id: doctorId,
        room_id: roomId,
        appointment_type_id: appointmentTypeId,
        full_name: fullName.trim(),
        date_of_birth: dateOfBirth,
        registration_date: patientDetails.registrationDate || undefined,
        use_parent_id_number: patientDetails.useParentIdNumber,
        is_external_patient: patientDetails.isExternalPatient,
        email: patientDetails.email,
        title: patientDetails.title,
        gender: patientDetails.gender.trim(),
        nationality: patientDetails.nationality,
        referred_by: patientDetails.referredBy,
        home_address: patientDetails.homeAddress.trim(),
        home_postcode: patientDetails.homePostcode,
        home_city: patientDetails.homeCity,
        home_state: patientDetails.homeState.trim(),
        home_office_phone: patientDetails.homeOfficePhone.trim(),
        mobile_phone: patientDetails.mobilePhone.trim(),
        next_of_kin_name: patientDetails.nextOfKinName.trim(),
        next_of_kin_relationship: patientDetails.nextOfKinRelationship,
        next_of_kin_contact: patientDetails.nextOfKinContact.trim(),
        next_of_kin_email: patientDetails.nextOfKinEmail,
        next_of_kin_address: patientDetails.nextOfKinAddress,
        matric_no: patientDetails.matricNo,
        year_of_study: patientDetails.yearOfStudy ? Number(patientDetails.yearOfStudy) : undefined,
        faculty: patientDetails.faculty,
        id_type: idType,
        id_number: idNumber.trim(),
        checkin_method: checkinMethod,
        is_checkin_verified: isCheckinVerified,
        ...consentBody(consent, minor),
      };
      const result = await registerWalkin(
        patientDetails.autoRn
          ? { ...registrationFields, auto_rn: true }
          : {
              ...registrationFields,
              auto_rn: false,
              registration_no: patientDetails.registrationNo.trim(),
            },
      );
      setRegistration(result);
    } catch (requestError) {
      setError(registrationErrorMessage(requestError));
      // A 404 means a selected option was removed after the page loaded.
      if (requestError instanceof ApiError && requestError.status === 404) await reloadClinicResources();
      // A 409 can mean time off was added after the page loaded.
      if (requestError instanceof ApiError && requestError.status === 409) await reloadTimeOff();
    } finally {
      setSubmitting(false);
    }
  }

  const missingOptions = [
    doctors.length === 0 && "doctor",
    rooms.length === 0 && "visiting room",
    appointmentTypes.length === 0 && "appointment type",
  ].filter(Boolean);

  return (
    <div className="min-h-screen bg-[#f5f7f6] text-slate-900">
      <StaffNavigation active="walk-ins" />
      <main className="min-w-0 lg:ml-60">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-7 lg:px-9 lg:py-8">
          <div className="mb-6">
            <p className="text-xs font-semibold text-slate-500">Dashboard <span className="px-1">›</span> Walk-ins</p>
            <h1 className="mt-2 text-2xl font-black tracking-tight text-teal-900 sm:text-3xl">Walk-In Registration</h1>
            <p className="mt-1 text-sm text-slate-600">Verify the patient’s identity and add them to the clinic queue.</p>
          </div>

          {error ? (
            <div role="alert" className="mb-5 flex items-start justify-between gap-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              <p>{error}</p>
            </div>
          ) : null}

          {loading ? <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600">Loading registration options…</p> : null}
          {!loading && registration ? (
            <QueueSuccess
              registration={registration}
              doctorName={doctors.find((doctor) => doctor.doctor_id === doctorId)?.full_name ?? "the selected doctor"}
              roomName={rooms.find((room) => room.room_id === roomId)?.name ?? "the selected room"}
              onRegisterAnother={resetForm}
            />
          ) : null}
          {cameraOpen ? (
            <CameraDialog
              onClose={() => setCameraOpen(false)}
              onPhoto={(file) => {
                setCameraOpen(false);
                void handleFileChange(file);
              }}
            />
          ) : null}
          {!loading && !registration ? (
            <form onSubmit={submitRegistration}>
              <fieldset
                disabled={submitting || ocrLoading}
                aria-busy={submitting || ocrLoading}
                className="min-w-0 space-y-5 border-0 p-0"
              >
                <legend className="sr-only">Walk-in registration details</legend>
              <div className="grid gap-5 xl:grid-cols-[1.05fr_0.95fr]">
                <SectionCard title="Identity Verification" description="Scan a MyKad (IC), or enter the details manually.">
                  <input
                    ref={fileInput}
                    id="id-image"
                    type="file"
                    accept="image/jpeg,image/png"
                    onChange={(event) => void handleFileChange(event.target.files?.[0])}
                    className="peer sr-only"
                  />
                  <label
                    htmlFor="id-image"
                    className="flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center transition hover:border-teal-600 hover:bg-teal-50/50 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-teal-700"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-100 text-lg text-teal-800" aria-hidden="true">
                      ▣
                    </span>
                    <span className="mt-2 text-sm font-bold text-slate-800">
                      {ocrLoading ? "Reading IC…" : selectedFileName || "Upload MyKad (IC) photo"}
                    </span>
                    <span className="mt-1 text-xs text-slate-500">JPG or PNG · up to 5 MB</span>
                  </label>
                  <p className="mt-2 text-center text-xs text-slate-600">
                    For the most accurate results, use your phone to take the picture.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="mt-3 h-11 w-full rounded-xl border border-teal-700 text-sm font-bold text-teal-800 transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Scan IC with camera
                  </button>
                  {ocrMessage ? (
                    <p role={ocrSucceeded ? "status" : "alert"} className={`mt-3 rounded-lg px-3 py-2 text-sm ${ocrSucceeded ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
                      {ocrMessage}
                    </p>
                  ) : null}
                  <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                    <SelectField
                      id="id-type"
                      label="ID Type"
                      value={idType}
                      onChange={(value) => {
                        setIdType(value as WalkinIdType);
                        setIsCheckinVerified(false);
                      }}
                      options={[
                        { value: "ic", label: "MyKad / IC" },
                        { value: "matric", label: "Matric card" },
                        { value: "passport", label: "Passport" },
                      ]}
                      required
                    />
                    <TextField
                      id="id-number"
                      label="ID Number"
                      value={idNumber}
                      onChange={(value) => {
                        setIdNumber(value);
                        setIsCheckinVerified(false);
                      }}
                      required
                      maxLength={64}
                      placeholder="Enter ID number"
                    />
                  </div>
                  {ocrSucceeded ? (
                    <label className="mt-4 flex items-start gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        id="id-verified"
                        checked={isCheckinVerified}
                        onChange={(event) => setIsCheckinVerified(event.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-teal-700"
                      />
                      <span>I verified the detected ID number against the document</span>
                    </label>
                  ) : null}
                </SectionCard>

                <SectionCard title="Patient Details & Registration">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      id="full-name"
                      label="Full Name"
                      value={fullName}
                      onChange={setFullName}
                      required
                      maxLength={120}
                      autoComplete="name"
                      placeholder="Name as shown on ID"
                    />
                    <TextField
                      id="registration-no"
                      label="Registration No"
                      value={patientDetails.registrationNo}
                      onChange={(value) => updatePatientDetails("registrationNo", value)}
                      required={!patientDetails.autoRn}
                      disabled={patientDetails.autoRn}
                      maxLength={64}
                      placeholder={patientDetails.autoRn ? "Generated when saved" : "Enter registration number"}
                    />
                    <TextField
                      id="registration-date"
                      label="Registration Date"
                      value={patientDetails.registrationDate}
                      onChange={(value) => updatePatientDetails("registrationDate", value)}
                      type="date"
                    />
                    <TextField
                      id="title"
                      label="Title"
                      value={patientDetails.title}
                      onChange={(value) => updatePatientDetails("title", value)}
                      maxLength={40}
                    />
                    <TextField
                      id="gender"
                      label="Gender"
                      value={patientDetails.gender}
                      onChange={(value) => updatePatientDetails("gender", value)}
                      required
                      maxLength={40}
                    />
                    <TextField
                      id="date-of-birth"
                      label="Date of Birth"
                      value={dateOfBirth}
                      onChange={setDateOfBirth}
                      type="date"
                      required
                    />
                    <TextField
                      id="age"
                      label="Age"
                      value={String(ageFromDateOfBirth(dateOfBirth) ?? "")}
                      readOnly
                      placeholder="Calculated from date of birth"
                    />
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <CheckboxField
                      id="auto-rn"
                      label="Auto RN"
                      checked={patientDetails.autoRn}
                      onChange={(checked) => updatePatientDetails("autoRn", checked)}
                    />
                    <CheckboxField
                      id="use-parent-id-number"
                      label="Use Parent ID Number"
                      checked={patientDetails.useParentIdNumber}
                      onChange={(checked) => updatePatientDetails("useParentIdNumber", checked)}
                    />
                    <CheckboxField
                      id="external-patient"
                      label="External Patient"
                      checked={patientDetails.isExternalPatient}
                      onChange={(checked) => updatePatientDetails("isExternalPatient", checked)}
                    />
                  </div>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <TextField
                      id="nationality"
                      label="Nationality"
                      value={patientDetails.nationality}
                      onChange={(value) => updatePatientDetails("nationality", value)}
                      maxLength={80}
                    />
                    <TextField
                      id="referred-by"
                      label="Referred By"
                      value={patientDetails.referredBy}
                      onChange={(value) => updatePatientDetails("referredBy", value)}
                      maxLength={120}
                    />
                  </div>
                </SectionCard>
              </div>

              <SectionCard title="Contact & Address Details">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <TextField
                      id="home-address"
                      label="Home Address"
                      value={patientDetails.homeAddress}
                      onChange={(value) => updatePatientDetails("homeAddress", value)}
                      required
                      maxLength={500}
                      autoComplete="street-address"
                    />
                  </div>
                  <TextField
                    id="home-postcode"
                    label="Home Postcode"
                    value={patientDetails.homePostcode}
                    onChange={(value) => updatePatientDetails("homePostcode", value)}
                    maxLength={20}
                    autoComplete="postal-code"
                  />
                  <TextField
                    id="home-city"
                    label="Home City"
                    value={patientDetails.homeCity}
                    onChange={(value) => updatePatientDetails("homeCity", value)}
                    maxLength={100}
                    autoComplete="address-level2"
                  />
                  <TextField
                    id="home-state"
                    label="Home State"
                    value={patientDetails.homeState}
                    onChange={(value) => updatePatientDetails("homeState", value)}
                    required
                    maxLength={100}
                    autoComplete="address-level1"
                  />
                  <TextField
                    id="home-office-phone"
                    label="Home / Office Phone No"
                    value={patientDetails.homeOfficePhone}
                    onChange={(value) => updatePatientDetails("homeOfficePhone", value)}
                    type="tel"
                    required
                    maxLength={30}
                    autoComplete="tel"
                    placeholder="e.g. 03-1234 5678"
                  />
                  <TextField
                    id="mobile-phone"
                    label="Mobile Phone No"
                    value={patientDetails.mobilePhone}
                    onChange={(value) => updatePatientDetails("mobilePhone", value)}
                    type="tel"
                    required
                    maxLength={30}
                    autoComplete="tel"
                    placeholder="e.g. 012-345 6789"
                  />
                  <TextField
                    id="patient-email"
                    label="E-mail"
                    value={patientDetails.email}
                    onChange={(value) => updatePatientDetails("email", value)}
                    type="email"
                    maxLength={254}
                    autoComplete="email"
                  />
                </div>
              </SectionCard>

              <div className="grid gap-5 lg:grid-cols-2">
                <SectionCard title="Next of Kin">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      id="next-of-kin-name"
                      label="Name"
                      value={patientDetails.nextOfKinName}
                      onChange={(value) => updatePatientDetails("nextOfKinName", value)}
                      required
                      maxLength={120}
                    />
                    <TextField
                      id="next-of-kin-relationship"
                      label="Relationship"
                      value={patientDetails.nextOfKinRelationship}
                      onChange={(value) => updatePatientDetails("nextOfKinRelationship", value)}
                      maxLength={80}
                    />
                    <TextField
                      id="next-of-kin-contact"
                      label="Contact"
                      value={patientDetails.nextOfKinContact}
                      onChange={(value) => updatePatientDetails("nextOfKinContact", value)}
                      type="tel"
                      required
                      maxLength={30}
                      autoComplete="tel"
                    />
                    <TextField
                      id="next-of-kin-email"
                      label="E-mail"
                      value={patientDetails.nextOfKinEmail}
                      onChange={(value) => updatePatientDetails("nextOfKinEmail", value)}
                      type="email"
                      maxLength={254}
                    />
                    <div className="sm:col-span-2">
                      <TextField
                        id="next-of-kin-address"
                        label="Address"
                        value={patientDetails.nextOfKinAddress}
                        onChange={(value) => updatePatientDetails("nextOfKinAddress", value)}
                        maxLength={500}
                      />
                    </div>
                  </div>
                </SectionCard>

                <SectionCard title="For UM Student Only">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      id="matric-no"
                      label="Matric No"
                      value={patientDetails.matricNo}
                      onChange={(value) => updatePatientDetails("matricNo", value)}
                      maxLength={64}
                    />
                    <SelectField
                      id="year-of-study"
                      label="Year of Study"
                      value={patientDetails.yearOfStudy}
                      onChange={(value) => updatePatientDetails("yearOfStudy", value)}
                      options={yearOfStudyOptions}
                    />
                    <div className="sm:col-span-2">
                      <TextField
                        id="faculty"
                        label="Faculty"
                        value={patientDetails.faculty}
                        onChange={(value) => updatePatientDetails("faculty", value)}
                        maxLength={120}
                      />
                    </div>
                  </div>
                </SectionCard>
              </div>

              <SectionCard title="Visit Details & Queue" description="Walk-in registration is available in AM mode.">
                <div className="grid gap-4 md:grid-cols-2">
                  <SelectField
                    id="doctor"
                    label="Doctor"
                    value={doctorId}
                    onChange={setDoctorId}
                    options={doctors.map((doctor) => {
                      const away = isAway(timeOff, doctor.doctor_id);
                      return {
                        value: doctor.doctor_id,
                        label: away ? `${doctor.full_name} (away)` : doctor.full_name,
                        disabled: away,
                      };
                    })}
                    required
                  />
                  <SelectField
                    id="room"
                    label="Visiting Room"
                    value={roomId}
                    onChange={setRoomId}
                    options={rooms.map((room) => ({ value: room.room_id, label: room.name }))}
                    required
                  />
                  <SelectField
                    id="appointment-type"
                    label="Appointment Type"
                    value={appointmentTypeId}
                    onChange={setAppointmentTypeId}
                    options={appointmentTypes.map((type) => ({
                      value: type.appointment_type_id,
                      label: type.appointment_type,
                    }))}
                    required
                  />
                </div>
                <div className="mt-5">
                  <ConsentFields value={consent} onChange={setConsent} minor={minor} audience="staff" />
                </div>
                {missingOptions.length > 0 ? (
                  <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    Walk-ins cannot be registered because there is no active {missingOptions.join(" or ")}. Ask an administrator to add one.
                  </p>
                ) : null}
                <div className="mt-5 flex flex-col-reverse gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={resetForm}
                    disabled={submitting || ocrLoading}
                    className="inline-flex h-11 items-center justify-center rounded-full border border-slate-300 bg-white px-5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    Clear form
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || ocrLoading || missingOptions.length > 0}
                    className="inline-flex h-11 items-center justify-center rounded-full bg-teal-800 px-6 text-sm font-bold text-white transition hover:bg-teal-900 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? "Registering…" : "Save & Add to Queue"}
                  </button>
                </div>
              </SectionCard>
              </fieldset>
            </form>
          ) : null}
        </div>
      </main>
    </div>
  );
}
