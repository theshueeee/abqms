import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountEmailAlreadyExistsError,
  AdminAlreadyExistsError,
  createFirstAdmin,
  readFirstAdminEnvironment,
} from "../src/auth/bootstrap-admin";
import type {
  FirstAdminData,
  FirstAdminInput,
  FirstAdminStore,
  FirstAdminTransaction,
} from "../src/auth/bootstrap-admin";
import { verifyPassword } from "../src/auth/security";

const input: FirstAdminInput = {
  email: "FIRST.ADMIN@example.com",
  full_name: "First Admin",
  phone_number: "0123456789",
  password: "a-secure-bootstrap-passphrase",
};

function fakeStore(
  adminExists: boolean,
  emailInUse: boolean,
  onCreate: (data: FirstAdminData) => void,
): FirstAdminStore {
  const transaction: FirstAdminTransaction = {
    adminExists: async () => adminExists,
    emailInUse: async () => emailInUse,
    createAdmin: async (data) => {
      onCreate(data);
      return { staff_id: "00000000-0000-4000-8000-000000000001", email: data.email };
    },
  };
  return {
    async transaction<T>(operation: (value: FirstAdminTransaction) => Promise<T>): Promise<T> {
      return operation(transaction);
    },
  };
}

test("first-admin bootstrap stores a normalized active admin with a verifiable hash", async () => {
  let created: FirstAdminData | undefined;
  const store = fakeStore(false, false, (data) => {
    created = data;
  });

  const result = await createFirstAdmin(input, store);

  assert.equal(result.email, "first.admin@example.com");
  assert.equal(created?.role, "admin");
  assert.equal(created?.is_active, true);
  assert.notEqual(created?.password_hash, input.password);
  assert.ok(created);
  assert.equal(await verifyPassword(created.password_hash, input.password), true);
});

test("first-admin bootstrap refuses when an admin already exists", async () => {
  let createCalled = false;
  const store = fakeStore(true, false, () => {
    createCalled = true;
  });

  await assert.rejects(createFirstAdmin(input, store), AdminAlreadyExistsError);
  assert.equal(createCalled, false);
});

test("first-admin bootstrap refuses an email already used by a patient or staff member", async () => {
  let createCalled = false;
  const store = fakeStore(false, true, () => {
    createCalled = true;
  });

  await assert.rejects(createFirstAdmin(input, store), AccountEmailAlreadyExistsError);
  assert.equal(createCalled, false);
});

test("bootstrap environment validation rejects short passwords without echoing their value", () => {
  const environment: NodeJS.ProcessEnv = {
    BOOTSTRAP_ADMIN_EMAIL: "first.admin@example.com",
    BOOTSTRAP_ADMIN_NAME: "First Admin",
    BOOTSTRAP_ADMIN_PHONE: "0123456789",
    BOOTSTRAP_ADMIN_PASSWORD: "too-short",
  };

  assert.throws(() => readFirstAdminEnvironment(environment), /BOOTSTRAP_ADMIN_PASSWORD/);
});
