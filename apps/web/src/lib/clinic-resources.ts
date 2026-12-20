import { apiRequest } from "@/lib/api";
import { listWalkinDoctors, listWalkinRooms } from "@/lib/walkin";

/** Doctors and rooms in one shape, so the Settings page can treat them alike. */
export type ClinicResourceItem = { id: string; name: string };

export type ClinicResourceApi = {
  list: () => Promise<ClinicResourceItem[]>;
  add: (name: string) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

export type BlockingCounts = { active_tickets: number; upcoming_appointments?: number };

function writeApi(path: "/doctors" | "/rooms", nameField: "full_name" | "name") {
  const body = (name: string) => JSON.stringify({ [nameField]: name });
  return {
    add: async (name: string) => {
      await apiRequest(path, { method: "POST", body: body(name) });
    },
    rename: async (id: string, name: string) => {
      await apiRequest(`${path}/${id}`, { method: "PATCH", body: body(name) });
    },
    remove: async (id: string) => {
      await apiRequest(`${path}/${id}`, { method: "DELETE" });
    },
  };
}

export const doctorsApi: ClinicResourceApi = {
  list: async () => (await listWalkinDoctors()).map((doctor) => ({ id: doctor.doctor_id, name: doctor.full_name })),
  ...writeApi("/doctors", "full_name"),
};

export const roomsApi: ClinicResourceApi = {
  list: async () => (await listWalkinRooms()).map((room) => ({ id: room.room_id, name: room.name })),
  ...writeApi("/rooms", "name"),
};
