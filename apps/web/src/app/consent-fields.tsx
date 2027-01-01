import { type ConsentAnswer } from "@/lib/privacy";

const TEXT = {
  patient: {
    agree: "I have read the Privacy Notice. I agree to the clinic using my personal data, including information about my dental visits, and storing it outside Malaysia, as the notice describes.",
    agreeMs: "Saya telah membaca Notis Privasi. Saya bersetuju klinik menggunakan data peribadi saya, termasuk maklumat lawatan pergigian saya, dan menyimpannya di luar Malaysia, seperti yang diterangkan dalam notis.",
    ai: "Optional: I agree to the clinic sending my attendance record, without my name or contact details, to an AI service in the United States to help staff review my account.",
    aiMs: "Pilihan: Saya bersetuju klinik menghantar rekod kehadiran saya, tanpa nama atau butiran hubungan, kepada perkhidmatan AI di Amerika Syarikat untuk membantu kakitangan menyemak akaun saya.",
  },
  staff: {
    agree: "The patient, or their parent or guardian, was shown the Privacy Notice and agrees to it.",
    agreeMs: "Pesakit, atau ibu bapa atau penjaganya, telah ditunjukkan Notis Privasi dan bersetuju dengannya.",
    ai: "Optional: they also agree to AI summaries of the attendance record.",
    aiMs: "Pilihan: mereka juga bersetuju dengan ringkasan AI bagi rekod kehadiran.",
  },
};

/** FR-PRIV-02…05: two separate answers, neither ticked in advance, in English and Malay. */
export function ConsentFields({
  value,
  onChange,
  minor,
  audience = "patient",
  disabled,
}: {
  value: ConsentAnswer;
  onChange: (value: ConsentAnswer) => void;
  minor: boolean;
  audience?: keyof typeof TEXT;
  disabled?: boolean;
}) {
  const text = TEXT[audience];
  const box = (id: string, key: "agreed" | "ai", english: string, malay: string, required: boolean) => (
    <label htmlFor={id} className="flex items-start gap-3 text-sm leading-6 text-slate-800">
      <input
        id={id}
        type="checkbox"
        checked={value[key]}
        onChange={(event) => onChange({ ...value, [key]: event.target.checked })}
        required={required}
        disabled={disabled}
        className="mt-1 h-4 w-4 shrink-0 accent-[#087b78]"
      />
      <span>
        {english}
        <span lang="ms" className="mt-1 block text-slate-500">{malay}</span>
      </span>
    </label>
  );
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <a href="/privacy" target="_blank" rel="noopener" className="inline-block text-sm font-bold text-[#087b78] underline">
        Read the Privacy Notice / <span lang="ms">Baca Notis Privasi</span>
      </a>
      {minor ? (
        <div>
          <label htmlFor="guardian-name" className="mb-2 block text-sm font-semibold text-slate-800">
            Parent or guardian’s name (patient is under 18)
            <span lang="ms" className="block font-normal text-slate-500">Nama ibu bapa atau penjaga (pesakit di bawah 18 tahun)</span>
          </label>
          <input
            id="guardian-name"
            value={value.guardianName}
            onChange={(event) => onChange({ ...value, guardianName: event.target.value })}
            required
            minLength={2}
            maxLength={120}
            disabled={disabled}
            className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
          />
          <p className="mt-2 text-xs text-slate-600">
            The parent or guardian must give the answers below. / <span lang="ms">Ibu bapa atau penjaga mesti memberikan jawapan di bawah.</span>
          </p>
        </div>
      ) : null}
      {box("privacy-consent", "agreed", text.agree, text.agreeMs, true)}
      {box("ai-consent", "ai", text.ai, text.aiMs, false)}
    </div>
  );
}
