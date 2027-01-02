---
id: COMPLIANCE-PDPA
title: PDPA Compliance
status: active
parent: docs/SPEC.md
related: [features/F-21-privacy-notice-and-consent.md, features/F-22-remove-walkin-fields.md, features/F-23-my-data-and-deletion.md, features/F-24-retention-and-access-log.md, requirements/open-questions.md]
last_verified: 2027-01-01
---

# PDPA Compliance

**DentaQueue is designed to comply with the seven principles of the Personal Data Protection Act 2010 (Act 709).**

DentaQueue is a student project that uses made-up patients. Software alone cannot make a clinic compliant: section 6
lists what a clinic must still do before it uses the system with real patients. This document is not legal advice.

In this document, "the Act" is Act 709 (2026 reprint), "the Regulations" are the Personal Data Protection
Regulations 2013, and "the Standard" is the Personal Data Protection Standard 2015. Links are in section 7.

The Act treats information about a person's physical or mental health as sensitive personal data (s.4). A dental
booking can reveal that someone is receiving care, so DentaQueue treats visit records as sensitive and asks for
explicit consent (s.40).

## 1. The seven principles

| Principle | What DentaQueue does | Where |
|---|---|---|
| **General** (s.6, s.40; Reg. 3) | Refuses to create an account or walk-in record without explicit consent, and records its date and notice version. Patients from before this rule are asked when they next open the portal. Consent to AI summaries is separate and optional. Under 18, a parent or guardian's name is required. Twelve fields the clinic did not need, such as religion and race, were removed. | `F-21`, `F-22` |
| **Notice and Choice** (s.7; Reg. 4) | Publishes a notice in English covering each item in s.7(1). **Gap:** s.7(3) also requires the notice in Malay; the Malay version was removed on 2027-01-02. Patients are asked to agree again when it changes. | `F-21`, `/privacy` |
| **Disclosure** (s.8; Reg. 5) | Shares data only with the kinds of company named in the notice. Section 3 is the disclosure list. | `F-21`, section 3 |
| **Security** (s.9; Reg. 6; Standard 4) | Follows the security policy in section 2. | `F-02`, `F-03`, `F-15`, `F-24` |
| **Retention** (s.10; Reg. 7; Standard 6) | Lists patients with no visit or sign-in for 24 months so that an admin can review and delete them. Deletes old security records every hour. Logs each patient deletion. | `F-23`, `F-24` |
| **Data Integrity** (s.11; Reg. 8; Standard 7) | Lets patients correct their own contact details, date of birth and next of kin at any time. | `F-23` |
| **Access** (s.12, ss.30–37) | Shows patients the data held about them, in a form they can print or save. | `F-23`, `/patient/my-data` |

Related duties:

| Duty | What DentaQueue does |
|---|---|
| Withdrawing consent (s.38) | Patients can turn AI consent off, which deletes their AI summaries, or delete their account. An admin can delete the data of patients who cannot sign in. |
| Keeping records (s.44) | The audit log records consent, changes, deletions, patient searches and opened patient timelines. |
| Automated decisions (ADMP Guideline) | The system and the AI only suggest. An admin decides every flag, suspension and warning, and the notice says so. |

## 2. Security policy

Required by Regulation 6.

**Built into the system**

| Area | Rule |
|---|---|
| Staff access | Only an admin can create a staff account. Each person has their own login. Deactivating an account ends its sessions at once. |
| Patient access | Patients can open only their own records. The API checks this on every request. |
| Passwords | At least 12 characters, stored only as Argon2id hashes. Five wrong attempts block that address and email for 15 minutes. |
| Sessions | Last 24 hours by default. The browser cookie cannot be read by scripts and is sent only over HTTPS in production. Resetting a password ends every session. |
| Identity documents | A scanned image is read in memory by DentaQueue itself, not by an outside reading service, and is never stored. |
| AI | Receives attendance facts only, never a name, identity number or contact detail, and only for patients who agreed. |
| Access records | Staff searches and opened timelines are logged without the search text. Only admins can read the log. |

**Rules for clinic staff**

1. Do not share logins. Deactivate an account on the day a person leaves or changes role.
2. Lock the screen when leaving the counter.
3. Do not copy patient data to USB drives or personal devices without written approval from management.
4. Keep paper forms locked away. Shred collection forms within 14 days unless the law requires them (Standard 6).
5. Keep computers updated and protected against malware.
6. Do not write patients' names in free-text notes such as time-off reasons. Deletion does not search those notes.
7. Report a suspected breach to the clinic manager immediately.

**Known limits**

- Every staff account has the same admin role and there is no two-step login.
- Queue, schedule and review-list screens refresh every few seconds, so looking at them is not logged.
- Database backups keep deleted data until they expire.

## 3. Disclosure list and transfers outside Malaysia

Required by Regulation 5. The names are those planned for deployment; confirm them, and each hosting region, before
going live.

| Receiver | Purpose | Data | Location |
|---|---|---|---|
| Neon | Database | All stored data | Singapore |
| Render | Runs the API | All data while it is processed | Region chosen at deployment |
| Vercel | Runs the website | Data shown on or sent from the pages | Region chosen at deployment |
| Gmail (Google) | Password-reset email | Email address and reset link | Outside Malaysia |
| Browser push services, such as Google, Apple, Mozilla and Microsoft | Booking messages and reminders | Encrypted message and the browser's push address | Outside Malaysia |
| Groq | Optional AI summary | Attendance counts and timings, account status; no identity | United States |

**Legal basis for the transfers:** the patient's consent, s.129(3)(a). The notice names the kinds of receiver and the
purpose, and the consent is recorded, as the Cross-Border Transfer Guideline asks (paras. 7 and 16). Groq needs the
separate AI consent: without it, nothing is sent.

**Groq's own retention:** Groq may keep requests for up to 30 days to investigate faults and abuse unless Zero Data
Retention is turned on. Turn it on before using the AI summary. `OQ-29` stays open until the clinic approves the
service and its data terms are recorded.

## 4. If there is a data breach

Required by s.12B and the Data Breach Notification Guideline. A breach is any loss, misuse or unauthorised access of
personal data. Because visit records are treated as sensitive, assume that a breach involving them must be notified.

1. **Contain it.** Deactivate affected staff accounts, change exposed passwords and keys, and take the system offline
   if needed. Keep the audit log as evidence.
2. **Assess it.** Write down what happened, when, which data and how many patients.
3. **Tell the Commissioner** as soon as possible, and **within 72 hours**, if significant harm is likely or more than
   1,000 people are affected.
4. **Tell each affected patient directly** if significant harm is likely, **within 7 days** of telling the
   Commissioner. Say what happened, the possible consequences, what the clinic is doing, what they can do, and who to
   contact.
5. **Record it** in a breach register, even if nobody had to be notified. Keep each entry for at least two years.

## 5. Patient requests

| Request | How it is handled |
|---|---|
| See or copy my data | My Data page |
| Correct my details | My Data page. The clinic corrects identity numbers and registration details. |
| Stop AI summaries | My Data page |
| Delete my data | My Data page, or an admin in Settings → Patient privacy. It is refused while the patient is in today's queue. |
| Copy of staff notes or AI summaries | By the clinic, on written request |
| Send my data to another clinic (s.43A) | By the clinic, on written request, where technically possible. There is no automatic transfer. |

Access and correction requests must be answered **within 21 days** (s.31, s.35). The clinic should acknowledge each
written request (Regs. 9 and 11) and keep a record of it.

## 6. Before using real patient data

The clinic must:

- [ ] Get legal advice on whether the Act applies to it. The Act covers commercial transactions (s.2) and excludes
      the Federal and State Governments (s.3). Universiti Malaya should confirm its position.
- [ ] Check whether it must register with the Commissioner (s.14).
- [ ] Decide whether it needs a data protection officer (s.12A): more than 20,000 people, sensitive data of more than
      10,000 people, or regular and systematic monitoring. If not, record why.
- [ ] Sign data processing contracts with every receiver in section 3 (Standard 4).
- [ ] Record each overseas receiver's name, contact, country, data and purpose.
- [ ] Confirm how long the law requires dental records to be kept **before** deleting any patient, and whether
      patients may delete their own accounts during that time.
- [ ] Replace the placeholder contact in the privacy notice, and restore a Malay version checked by a fluent speaker.
- [ ] Check that guardians are who they say they are. The system records only a name.
- [ ] Close `OQ-29`, or leave the AI summary turned off.
- [ ] Train staff on section 2 and name the person who handles sections 4 and 5.

## 7. Sources

- [Act 709, 2026 reprint](https://www.pdp.gov.my/wp-content/uploads/2026/10/Akta-709-cetakan-semula-2026-BI.pdf)
- [Personal Data Protection Regulations 2013](https://www.pdp.gov.my/wp-content/uploads/2024/06/PERATURAN-PERLINDUNGAN-DATA-PERIBADI-2013.pdf)
- [Personal Data Protection Standard 2015](https://www.pdp.gov.my/wp-content/uploads/2024/07/LatestStandard.pdf)
- [Data Protection Officer Guideline](https://www.pdp.gov.my/wp-content/uploads/2025/08/GP_DPO_ENG.pdf)
- [Data Breach Notification Guideline](https://www.pdp.gov.my/wp-content/uploads/2025/08/GP_DBN_ENG.pdf)
- [Cross-Border Transfer Guideline](https://www.pdp.gov.my/wp-content/uploads/2025/08/BUKU-GARIS-PANDUAN-PEMINDAHAN-DATA-PERIBADI-RENTAS-SEMPADAN-CBPDT-BI.pdf)
- [Automated Decision-Making and Profiling (ADMP) Guideline](https://www.pdp.gov.my/wp-content/uploads/2026/04/Automated-Decision-Making-And-Profiling-Guideline-ADMP.pdf)
- [Groq: Your Data](https://console.groq.com/docs/your-data)
