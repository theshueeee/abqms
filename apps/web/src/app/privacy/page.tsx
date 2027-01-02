import type { Metadata } from "next";
import { NOTICE_VERSION } from "@/lib/privacy";

export const metadata: Metadata = { title: "Privacy Notice" };

// FR-PRIV-01 (PDPA s.7). Changing the text means a new NOTICE_VERSION here and in the API, which asks patients again.
type Section = { title: string; body: string[] };

const sections: Section[] = [
  { title: "What we collect", body: [
    "From everyone: name, phone number, email address, date of birth, and your bookings, visits, cancellations and queue records. These can show that you are receiving dental care, so we treat them as sensitive.",
    "At the counter: identity document number, gender, home address, next of kin, and the other details on the registration form. If staff scan your identity document, the image is read once and never stored.",
    "When you use the portal: sign-in times and your internet (IP) address.",
  ] },
  { title: "Where it comes from", body: ["From you, your parent or guardian, your identity document, and clinic staff who record your visits."] },
  { title: "Why we use it", body: [
    "To register you, book and manage visits, run the queue, send reminders, contact you or your next of kin, keep the system secure, and review accounts with repeated missed visits. We do not use it for marketing.",
  ] },
  { title: "Who receives it", body: [
    "Companies that run parts of this system for the clinic: database hosting in Singapore, web hosting, email delivery, and your browser’s notification service. Some of them are outside Malaysia. We also disclose data when the law requires it.",
    "Only if you agree separately: an AI service in the United States receives your attendance record (counts of visits, and when missed or changed visits happened). It does not receive your name, identity number or contact details.",
  ] },
  { title: "AI and decisions", body: ["The AI writes a short summary and suggests an action. It decides nothing. A member of staff always makes the decision about your account."] },
  { title: "What you must provide", body: [
    "Name, phone number, email address and date of birth are required for a portal account. Fields marked * are required at the counter. Without them we cannot register you or book a visit. Other fields, and agreement to AI summaries, are optional and refusing does not affect your care.",
    "If you give us another person’s details, such as your next of kin, please tell them.",
  ] },
  { title: "How long we keep it", body: ["We keep your record while you are a patient of the clinic, or until you ask us to delete it, unless the law requires us to keep it longer."] },
  { title: "Your rights", body: [
    "You may ask to see, copy or correct your data, limit how we use it, withdraw your consent, or have your data deleted. Write to the contact below. We answer within 21 days. If you withdraw consent, we may no longer be able to offer you bookings.",
  ] },
  { title: "Under 18", body: ["A parent or guardian must read this notice and agree on the patient’s behalf."] },
];

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-[#f7f9f8] px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <header>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Privacy Notice</h1>
          <p className="mt-2 text-sm text-slate-600">Version {NOTICE_VERSION}</p>
        </header>
        <article className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <p className="text-sm leading-6 text-slate-600">
            How the General Dental Clinic uses your personal data, under the Personal Data Protection Act 2010 (Act 709).
          </p>
          {sections.map((section) => (
            <section key={section.title} className="mt-6">
              <h2 className="text-base font-bold text-slate-900">{section.title}</h2>
              {section.body.map((paragraph) => <p key={paragraph} className="mt-2 text-sm leading-6 text-slate-700">{paragraph}</p>)}
            </section>
          ))}
          <section className="mt-6 rounded-xl bg-slate-50 p-4">
            <h2 className="text-base font-bold text-slate-900">Questions, requests and complaints</h2>
            <p className="mt-2 text-sm leading-6 text-slate-700">
              Clinic Manager<br />03-0000 0000<br />privacy@example.com
            </p>
          </section>
        </article>
      </div>
    </main>
  );
}
