import { apiRequest } from "./api";

export type AdminAccount = {
  staff_id: string;
  full_name: string;
  email: string;
  phone_number: string;
  is_active: boolean;
  created_at: string;
  added_by: string | null;
};

export type NewAdmin = { full_name: string; email: string; phone_number: string; password: string };

export const adminsApi = {
  async currentId(): Promise<string> {
    return (await apiRequest<{ user: { id: string } }>("/auth/me", { method: "GET" })).user.id;
  },
  async list(): Promise<AdminAccount[]> {
    return (await apiRequest<{ staff: AdminAccount[] }>("/auth/staff", { method: "GET" })).staff;
  },
  async add(admin: NewAdmin): Promise<void> {
    await apiRequest("/auth/staff/create", { method: "POST", body: JSON.stringify({ ...admin, role: "admin" }) });
  },
  async setActive(id: string, isActive: boolean): Promise<void> {
    await apiRequest(`/auth/staff/${id}`, { method: "PATCH", body: JSON.stringify({ is_active: isActive }) });
  },
};
