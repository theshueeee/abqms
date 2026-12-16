"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ApiError, apiRequest } from "@/lib/api";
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

type WalkinIdType = "ic" | "matric" | "passport";

type WalkinPatientDetails = {
  registrationNo: string;
  registrationDate: string;
  autoRn: boolean;
  useParentIdNumber: boolean;
  isExternalPatient: boolean;
  title: string;
  gender: string;
  race: string;
  nationality: string;
  maritalStatus: string;
  religion: string;
  educationalLevel: string;
  occupationStatus: string;
  occupation: string;
  referredBy: string;
  okuNo: string;
  pensionerNo: string;
  homeAddress: string;
  homePostcode: string;
  homeCity: string;
  homeState: string;
  officeAddress: string;
  officePostcode: string;
  officeCity: string;
  officeState: string;
  homeOfficePhone: string;
  mobilePhone: string;
  email: string;
  nextOfKinName: string;
  nextOfKinRelationship: string;
  nextOfKinContact: string;
  nextOfKinEmail: string;
  nextOfKinAddress: string;
  matricNo: string;
  matricYear: string;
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
    race: "",
    nationality: "",
    maritalStatus: "",
    religion: "",
    educationalLevel: "",
    occupationStatus: "",
    occupation: "",
    referredBy: "",
    okuNo: "",
    pensionerNo: "",
    homeAddress: "",
    homePostcode: "",
    homeCity: "",
    homeState: "",
    officeAddress: "",
    officePostcode: "",
    officeCity: "",
    officeState: "",
    homeOfficePhone: "",
    mobilePhone: "",
    email: "",
    nextOfKinName: "",
    nextOfKinRelationship: "",
    nextOfKinContact: "",
    nextOfKinEmail: "",
    nextOfKinAddress: "",
    matricNo: "",
    matricYear: "",
    faculty: "",
  };
}

function ageFromDateOfBirth(dateOfBirth: string): string {
  const birthParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!birthParts) return "";

  const birthYear = Number(birthParts[1]);
  const birthMonth = Number(birthParts[2]);
  const birthDay = Number(birthParts[3]);
  const todayParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(todayParts.find((part) => part.type === type)?.value);
  const todayYear = value("year");
  const todayMonth = value("month");
  const todayDay = value("day");
  const age = todayYear - birthYear - (
    todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay) ? 1 : 0
  );
  return age >= 0 ? String(age) : "";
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

function StaffNavigation() {
  return (
    <>
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-slate-200 bg-[#f7f9f8] px-4 py-6 lg:flex">
        <Link href="/staff/walk-ins" className="px-2 text-sm font-black leading-tight text-slate-900">
          Faculty Management
          <span className="mt-1 block text-xs font-medium text-slate-500">Clinical Operations</span>
        </Link>
        <nav aria-label="Staff navigation" className="mt-8 space-y-1">
          <Link
            href="/staff/walk-ins"
            aria-current="page"
            className="flex h-10 items-center rounded-lg bg-teal-800 px-3 text-sm font-bold text-white"
          >
            Walk-ins
          </Link>
          <Link
            href="/staff/compliance"
            className="flex h-10 items-center rounded-lg px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            Account review
          </Link>
        </nav>
        <p className="mt-auto px-2 text-xs text-slate-500">Staff workspace</p>
      </aside>
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3 lg:hidden">
        <Link href="/staff/walk-ins" className="text-sm font-black text-teal-800">
          Faculty Management
        </Link>
        <Link href="/staff/compliance" className="text-sm font-semibold text-slate-600">
          Account review
        </Link>
      </header>
    </>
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
  options: Array<{ value: string; label: string }>;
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
          <option key={option.value} value={option.value}>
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
    </section>
  );
}

export default function WalkinRegistrationPage() {
  const [doctors, setDoctors] = useState<WalkinDoctor[]>([]);
  const [rooms, setRooms] = useState<WalkinRoom[]>([]);
  const [appointmentTypes, setAppointmentTypes] = useState<WalkinAppointmentType[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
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
  const fileInput = useRef<HTMLInputElement>(null);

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
        if (session.user.role !== "admin" && session.user.role !== "dental_assistant") {
          window.location.assign("/patient/dashboard");
          return;
        }
        const [doctorRows, roomRows, typeRows] = await Promise.all([
          listWalkinDoctors(),
          listWalkinRooms(),
          listWalkinAppointmentTypes(),
        ]);
        if (!cancelled) {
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
        setIdNumber(result.parsed_fields.id_number);
        setOcrSucceeded(true);
        setOcrMessage("ID number detected. Verify it against the document before registering.");
      } else {
        setOcrMessage("We couldn’t read the ID number. Enter it manually to continue.");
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
        race: patientDetails.race,
        nationality: patientDetails.nationality,
        marital_status: patientDetails.maritalStatus,
        religion: patientDetails.religion,
        educational_level: patientDetails.educationalLevel,
        occupation_status: patientDetails.occupationStatus,
        occupation: patientDetails.occupation,
        referred_by: patientDetails.referredBy,
        oku_no: patientDetails.okuNo,
        pensioner_no: patientDetails.pensionerNo,
        home_address: patientDetails.homeAddress.trim(),
        home_postcode: patientDetails.homePostcode,
        home_city: patientDetails.homeCity,
        home_state: patientDetails.homeState.trim(),
        office_address: patientDetails.officeAddress,
        office_postcode: patientDetails.officePostcode,
        office_city: patientDetails.officeCity,
        office_state: patientDetails.officeState,
        home_office_phone: patientDetails.homeOfficePhone.trim(),
        mobile_phone: patientDetails.mobilePhone.trim(),
        next_of_kin_name: patientDetails.nextOfKinName.trim(),
        next_of_kin_relationship: patientDetails.nextOfKinRelationship,
        next_of_kin_contact: patientDetails.nextOfKinContact.trim(),
        next_of_kin_email: patientDetails.nextOfKinEmail,
        next_of_kin_address: patientDetails.nextOfKinAddress,
        matric_no: patientDetails.matricNo,
        matric_year: patientDetails.matricYear ? Number(patientDetails.matricYear) : undefined,
        faculty: patientDetails.faculty,
        id_type: idType,
        id_number: idNumber.trim(),
        checkin_method: checkinMethod,
        is_checkin_verified: isCheckinVerified,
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
      setError(requestError instanceof ApiError ? requestError.message : "Unable to register this walk-in.");
      // A 404 means a selected option was removed after the page loaded.
      if (requestError instanceof ApiError && requestError.status === 404) await reloadClinicResources();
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
      <StaffNavigation />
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
          {!loading && !registration ? (
            <form onSubmit={submitRegistration}>
              <fieldset
                disabled={submitting || ocrLoading}
                aria-busy={submitting || ocrLoading}
                className="min-w-0 space-y-5 border-0 p-0"
              >
                <legend className="sr-only">Walk-in registration details</legend>
              <div className="grid gap-5 xl:grid-cols-[1.05fr_0.95fr]">
                <SectionCard title="Identity Verification" description="Scan an ID or enter the details manually.">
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
                      {ocrLoading ? "Reading ID…" : selectedFileName || "Upload ID document"}
                    </span>
                    <span className="mt-1 text-xs text-slate-500">JPG or PNG · up to 5 MB</span>
                  </label>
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
                      value={ageFromDateOfBirth(dateOfBirth)}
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
                      id="race"
                      label="Race"
                      value={patientDetails.race}
                      onChange={(value) => updatePatientDetails("race", value)}
                      maxLength={80}
                    />
                    <TextField
                      id="nationality"
                      label="Nationality"
                      value={patientDetails.nationality}
                      onChange={(value) => updatePatientDetails("nationality", value)}
                      maxLength={80}
                    />
                    <TextField
                      id="marital-status"
                      label="Marital Status"
                      value={patientDetails.maritalStatus}
                      onChange={(value) => updatePatientDetails("maritalStatus", value)}
                      maxLength={40}
                    />
                    <TextField
                      id="religion"
                      label="Religion"
                      value={patientDetails.religion}
                      onChange={(value) => updatePatientDetails("religion", value)}
                      maxLength={80}
                    />
                    <TextField
                      id="educational-level"
                      label="Educational Level"
                      value={patientDetails.educationalLevel}
                      onChange={(value) => updatePatientDetails("educationalLevel", value)}
                      maxLength={80}
                    />
                    <TextField
                      id="occupation-status"
                      label="Occupation Status"
                      value={patientDetails.occupationStatus}
                      onChange={(value) => updatePatientDetails("occupationStatus", value)}
                      maxLength={80}
                    />
                    <TextField
                      id="occupation"
                      label="Occupation"
                      value={patientDetails.occupation}
                      onChange={(value) => updatePatientDetails("occupation", value)}
                      maxLength={120}
                    />
                    <TextField
                      id="referred-by"
                      label="Referred By"
                      value={patientDetails.referredBy}
                      onChange={(value) => updatePatientDetails("referredBy", value)}
                      maxLength={120}
                    />
                    <TextField
                      id="oku-no"
                      label="OKU No"
                      value={patientDetails.okuNo}
                      onChange={(value) => updatePatientDetails("okuNo", value)}
                      maxLength={64}
                    />
                    <TextField
                      id="pensioner-no"
                      label="Pensioner No"
                      value={patientDetails.pensionerNo}
                      onChange={(value) => updatePatientDetails("pensionerNo", value)}
                      maxLength={64}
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
                    id="office-address"
                    label="Office Address"
                    value={patientDetails.officeAddress}
                    onChange={(value) => updatePatientDetails("officeAddress", value)}
                    maxLength={500}
                  />
                  <TextField
                    id="office-postcode"
                    label="Office Postcode"
                    value={patientDetails.officePostcode}
                    onChange={(value) => updatePatientDetails("officePostcode", value)}
                    maxLength={20}
                  />
                  <TextField
                    id="office-city"
                    label="Office City"
                    value={patientDetails.officeCity}
                    onChange={(value) => updatePatientDetails("officeCity", value)}
                    maxLength={100}
                  />
                  <TextField
                    id="office-state"
                    label="Office State"
                    value={patientDetails.officeState}
                    onChange={(value) => updatePatientDetails("officeState", value)}
                    maxLength={100}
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
                    <TextField
                      id="matric-year"
                      label="Year"
                      value={patientDetails.matricYear}
                      onChange={(value) => updatePatientDetails("matricYear", value)}
                      type="number"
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
                    options={doctors.map((doctor) => ({ value: doctor.doctor_id, label: doctor.full_name }))}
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
