import { prisma } from "../src/db";

/** Creates a bookable doctor that shares the id of an existing test staff member. */
export async function createDoctorWithId(doctorId: string, marker: string): Promise<void> {
  await prisma.doctor.create({ data: { doctor_id: doctorId, full_name: `${marker} ${doctorId}` } });
}
