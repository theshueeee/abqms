"use client";

import { doctorsApi, roomsApi } from "@/lib/clinic-resources";
import { ResourceCard } from "./resource-card";

export default function DoctorsAndRoomsPage() {
  return (
    <>
      <h1 className="text-3xl font-black tracking-tight text-slate-900">Doctors &amp; rooms</h1>
      <p className="mt-1 text-sm text-slate-600">Manage who and where walk-in patients can be assigned to.</p>
      <div className="mt-6 grid gap-5 lg:grid-cols-2 lg:items-start">
        <ResourceCard
          title="Doctors"
          singular="doctor"
          nameLabel="Doctor name"
          lastItemWarning="This is the only doctor. Walk-in registration and online booking stop until another is added."
          api={doctorsApi}
        />
        <ResourceCard
          title="Rooms"
          singular="room"
          nameLabel="Room name"
          lastItemWarning="This is the only room. Walk-in registration stops until another is added."
          api={roomsApi}
        />
      </div>
    </>
  );
}
