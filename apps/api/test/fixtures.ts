import { prisma } from "../src/db";
import { NOTICE_VERSION } from "../src/privacy/consent";

/** F-21: the consent every signup and walk-in registration must carry. */
export const consent = { privacy_consent: true, privacy_notice_version: NOTICE_VERSION };

/** Creates a bookable doctor that shares the id of an existing test staff member. */
export async function createDoctorWithId(doctorId: string, marker: string): Promise<void> {
  await prisma.doctor.create({ data: { doctor_id: doctorId, full_name: `${marker} ${doctorId}` } });
}
