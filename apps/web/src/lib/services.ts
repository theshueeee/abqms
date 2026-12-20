import { apiRequest } from "@/lib/api";

export type Service = {
  appointment_type_id: string;
  appointment_type: string;
  default_duration_minutes: number;
  is_active: boolean;
};

export type ServiceInput = Pick<Service, "appointment_type" | "default_duration_minutes">;

export const servicesApi = {
  /** Every service, including inactive ones. Admin only. */
  list: async () =>
    (await apiRequest<{ appointment_types: Service[] }>("/appointment-types/all", { method: "GET" }))
      .appointment_types,
  add: async (input: ServiceInput) => {
    await apiRequest("/appointment-types", { method: "POST", body: JSON.stringify(input) });
  },
  update: async (id: string, changes: Partial<ServiceInput> & { is_active?: boolean }) => {
    await apiRequest(`/appointment-types/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
  },
};
