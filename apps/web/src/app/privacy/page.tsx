import type { Metadata } from "next";
import { NOTICE_VERSION } from "@/lib/privacy";

export const metadata: Metadata = { title: "Privacy Notice / Notis Privasi" };

// FR-PRIV-01 (PDPA s.7). Changing the text means a new NOTICE_VERSION here and in the API, which asks patients again.
type Section = { title: string; body: string[] };

const english: Section[] = [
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

const malay: Section[] = [
  { title: "Data yang kami kumpul", body: [
    "Daripada semua pesakit: nama, nombor telefon, alamat e-mel, tarikh lahir, serta rekod tempahan, lawatan, pembatalan dan giliran anda. Maklumat ini boleh menunjukkan bahawa anda menerima rawatan pergigian, maka kami menganggapnya sebagai data sensitif.",
    "Di kaunter: nombor dokumen pengenalan, jantina, alamat rumah, waris terdekat, dan butiran lain dalam borang pendaftaran. Jika kakitangan mengimbas dokumen pengenalan anda, imej itu dibaca sekali sahaja dan tidak disimpan.",
    "Apabila anda menggunakan portal: masa log masuk dan alamat internet (IP) anda.",
  ] },
  { title: "Sumber data", body: ["Daripada anda, ibu bapa atau penjaga anda, dokumen pengenalan anda, dan kakitangan klinik yang merekodkan lawatan anda."] },
  { title: "Tujuan penggunaan", body: [
    "Untuk mendaftarkan anda, membuat dan mengurus tempahan, mengendalikan giliran, menghantar peringatan, menghubungi anda atau waris anda, menjaga keselamatan sistem, dan menyemak akaun yang kerap tidak hadir. Kami tidak menggunakannya untuk pemasaran.",
  ] },
  { title: "Pihak yang menerima data", body: [
    "Syarikat yang mengendalikan sebahagian sistem ini bagi pihak klinik: pengehosan pangkalan data di Singapura, pengehosan web, penghantaran e-mel, dan perkhidmatan pemberitahuan pelayar anda. Sebahagiannya berada di luar Malaysia. Kami juga mendedahkan data apabila dikehendaki oleh undang-undang.",
    "Hanya jika anda bersetuju secara berasingan: perkhidmatan AI di Amerika Syarikat menerima rekod kehadiran anda (bilangan lawatan, dan masa lawatan yang terlepas atau diubah). Perkhidmatan itu tidak menerima nama, nombor pengenalan atau butiran hubungan anda.",
  ] },
  { title: "AI dan keputusan", body: ["AI menulis ringkasan pendek dan mencadangkan tindakan. AI tidak membuat sebarang keputusan. Kakitangan klinik sentiasa membuat keputusan tentang akaun anda."] },
  { title: "Maklumat yang wajib diberikan", body: [
    "Nama, nombor telefon, alamat e-mel dan tarikh lahir adalah wajib untuk akaun portal. Ruangan bertanda * adalah wajib di kaunter. Tanpanya, kami tidak dapat mendaftarkan anda atau membuat tempahan. Ruangan lain dan persetujuan bagi ringkasan AI adalah pilihan, dan keengganan anda tidak menjejaskan rawatan.",
    "Jika anda memberikan butiran orang lain, seperti waris terdekat, sila maklumkan kepada mereka.",
  ] },
  { title: "Tempoh penyimpanan", body: ["Kami menyimpan rekod anda selagi anda menjadi pesakit klinik ini, atau sehingga anda meminta kami memadamkannya, melainkan undang-undang menghendaki tempoh yang lebih lama."] },
  { title: "Hak anda", body: [
    "Anda boleh meminta untuk melihat, menyalin atau membetulkan data anda, mengehadkan penggunaannya, menarik balik persetujuan, atau memadamkan data anda. Tulis kepada pihak yang dinyatakan di bawah. Kami menjawab dalam tempoh 21 hari. Jika anda menarik balik persetujuan, kami mungkin tidak lagi dapat menawarkan tempahan kepada anda.",
  ] },
  { title: "Di bawah 18 tahun", body: ["Ibu bapa atau penjaga mesti membaca notis ini dan memberikan persetujuan bagi pihak pesakit."] },
];

function Notice({ lang, title, intro, sections, contact }: { lang: "en" | "ms"; title: string; intro: string; sections: Section[]; contact: string }) {
  return (
    <article id={lang} lang={lang} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
      <h2 className="text-2xl font-bold text-[#087b78]">{title}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">{intro}</p>
      {sections.map((section) => (
        <section key={section.title} className="mt-6">
          <h3 className="text-base font-bold text-slate-900">{section.title}</h3>
          {section.body.map((paragraph) => <p key={paragraph} className="mt-2 text-sm leading-6 text-slate-700">{paragraph}</p>)}
        </section>
      ))}
      <section className="mt-6 rounded-xl bg-slate-50 p-4">
        <h3 className="text-base font-bold text-slate-900">{contact}</h3>
        <p className="mt-2 text-sm leading-6 text-slate-700">
          {lang === "en" ? "Clinic Manager" : "Pengurus Klinik"}<br />03-0000 0000<br />privacy@example.com
        </p>
      </section>
    </article>
  );
}

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-[#f7f9f8] px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <header>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Privacy Notice / <span lang="ms">Notis Privasi</span></h1>
          <p className="mt-2 text-sm text-slate-600">Version / <span lang="ms">Versi</span> {NOTICE_VERSION}</p>
          <nav aria-label="Language" className="mt-3 flex gap-4 text-sm font-bold text-[#087b78] underline">
            <a href="#en">English</a>
            <a href="#ms" lang="ms">Bahasa Melayu</a>
          </nav>
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Student project demo. The contact details are placeholders; do not enter real patient data. /{" "}
            <span lang="ms">Demo projek pelajar. Butiran hubungan adalah contoh sahaja; jangan masukkan data pesakit sebenar.</span>
          </p>
        </header>
        <Notice
          lang="en" title="Privacy Notice" sections={english} contact="Questions, requests and complaints"
          intro="How the General Dental Clinic uses your personal data, under the Personal Data Protection Act 2010 (Act 709)."
        />
        <Notice
          lang="ms" title="Notis Privasi" sections={malay} contact="Pertanyaan, permintaan dan aduan"
          intro="Cara Klinik Pergigian Am menggunakan data peribadi anda, di bawah Akta Perlindungan Data Peribadi 2010 (Akta 709)."
        />
      </div>
    </main>
  );
}
