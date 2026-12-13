import { StaffRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import { hashPassword, MIN_PASSWORD_LENGTH } from "./security";

const bootstrapInputSchema = z.object({
  email: z.string().trim().email(),
  full_name: z.string().trim().min(1),
  phone_number: z.string().trim().min(1),
  password: z.string().min(MIN_PASSWORD_LENGTH),
});

const bootstrapEnvironmentSchema = z.object({
  BOOTSTRAP_ADMIN_EMAIL: z.string().trim().email(),
  BOOTSTRAP_ADMIN_NAME: z.string().trim().min(1),
  BOOTSTRAP_ADMIN_PHONE: z.string().trim().min(1),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(MIN_PASSWORD_LENGTH),
});

export type FirstAdminInput = z.infer<typeof bootstrapInputSchema>;

export type FirstAdminData = {
  email: string;
  full_name: string;
  phone_number: string;
  password_hash: string;
  role: typeof StaffRole.admin;
  is_active: true;
};

export type FirstAdminRecord = {
  staff_id: string;
  email: string;
};

export type FirstAdminTransaction = {
  adminExists(): Promise<boolean>;
  emailInUse(email: string): Promise<boolean>;
  createAdmin(data: FirstAdminData): Promise<FirstAdminRecord>;
};

export type FirstAdminStore = {
  transaction<T>(operation: (transaction: FirstAdminTransaction) => Promise<T>): Promise<T>;
};

export class AdminAlreadyExistsError extends Error {
  constructor() {
    super("An admin account already exists. Use the staff provisioning endpoint instead.");
    this.name = "AdminAlreadyExistsError";
  }
}

export class AccountEmailAlreadyExistsError extends Error {
  constructor() {
    super("That email already belongs to an account.");
    this.name = "AccountEmailAlreadyExistsError";
  }
}

const prismaStore: FirstAdminStore = {
  transaction: (operation) =>
    prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('dentaqueue-first-admin'))`;
      return operation({
        adminExists: async () =>
          Boolean(
            await transaction.staff.findFirst({
              where: { role: StaffRole.admin },
              select: { staff_id: true },
            }),
          ),
        emailInUse: async (email) => {
          const [patient, staff] = await Promise.all([
            transaction.patient.findFirst({
              where: { email: { equals: email, mode: "insensitive" } },
              select: { patient_id: true },
            }),
            transaction.staff.findFirst({
              where: { email: { equals: email, mode: "insensitive" } },
              select: { staff_id: true },
            }),
          ]);
          return Boolean(patient || staff);
        },
        createAdmin: (data) =>
          transaction.staff.create({
            data,
            select: { staff_id: true, email: true },
          }),
      });
    }),
};

export function readFirstAdminEnvironment(environment: NodeJS.ProcessEnv): FirstAdminInput {
  const parsed = bootstrapEnvironmentSchema.safeParse(environment);
  if (!parsed.success) {
    const invalidNames = [...new Set(parsed.error.issues.map((issue) => issue.path[0]))];
    throw new Error(`Missing or invalid bootstrap environment variable(s): ${invalidNames.join(", ")}`);
  }

  return {
    email: parsed.data.BOOTSTRAP_ADMIN_EMAIL,
    full_name: parsed.data.BOOTSTRAP_ADMIN_NAME,
    phone_number: parsed.data.BOOTSTRAP_ADMIN_PHONE,
    password: parsed.data.BOOTSTRAP_ADMIN_PASSWORD,
  };
}

export async function createFirstAdmin(
  input: FirstAdminInput,
  store: FirstAdminStore = prismaStore,
): Promise<FirstAdminRecord> {
  const validated = bootstrapInputSchema.parse(input);
  return store.transaction(async (transaction) => {
    if (await transaction.adminExists()) throw new AdminAlreadyExistsError();
    const email = validated.email.toLowerCase();
    if (await transaction.emailInUse(email)) throw new AccountEmailAlreadyExistsError();
    return transaction.createAdmin({
      email,
      full_name: validated.full_name,
      phone_number: validated.phone_number,
      password_hash: await hashPassword(validated.password),
      role: StaffRole.admin,
      is_active: true,
    });
  });
}
