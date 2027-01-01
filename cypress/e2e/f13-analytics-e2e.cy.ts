import { consent, adminEmail, adminPassword, signInAsAdmin, uniqueIc, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database and the API clock at CLINIC_MOCK_NOW=2030-02-10T03:00:00.000Z
// (Sunday 11:00 clinic time); see "Walk-in end-to-end tests" in readme.md. Other end-to-end specs
// use the same day, so this spec checks what its own activity adds, then that the page shows it.
const DAY = "2030-02-10";
const SUNDAY = 7;
const ELEVEN = 3; // index of the 11:00 – 12:00 column

type Dashboard = {
  kpis: { walk_ins: { count: number }; avg_wait: { minutes: number | null } };
  daily_volume: { weekday: number; total: number; walk_in: number }[];
  visits_by_doctor: { doctors: { doctor_id: string; name: string; visits: number }[] };
  peak_hours: { rows: { weekday: number; counts: number[] }[] };
  overrides: { staff_id: string; name: string; count: number }[];
};

function dashboard() {
  return cy.request<Dashboard>(`${web}/api/analytics/dashboard?date=${DAY}`).its("body");
}

const sundayCell = (body: Dashboard) => body.peak_hours.rows.find((row) => row.weekday === SUNDAY)?.counts[ELEVEN] ?? 0;
const sundayVisits = (body: Dashboard) => body.daily_volume.find((day) => day.weekday === SUNDAY)?.total ?? 0;

(adminEmail && adminPassword ? describe : describe.skip)("F-13 Analytics, end to end", () => {
  it("counts real walk-ins, a call and an override, and shows them on the Reports page", () => {
    const unique = Date.now();
    const doctorName = `Dr Analytics ${unique}`;

    function register(doctorId: string, roomId: string, serviceId: string, idNumber: string, name: string) {
      return cy.request("POST", `${web}/api/walkin/register`, {
        ...consent, full_name: name,
        date_of_birth: "1991-07-21",
        gender: "Female",
        home_address: "7 Jalan Melur",
        home_state: "Selangor",
        home_office_phone: "0387654321",
        mobile_phone: "0112345678",
        next_of_kin_name: "Aminah Yusof",
        next_of_kin_contact: "0198765432",
        auto_rn: true,
        id_type: "ic",
        id_number: idNumber,
        doctor_id: doctorId,
        room_id: roomId,
        appointment_type_id: serviceId,
        checkin_method: "manual",
      });
    }

    signInAsAdmin();
    cy.request<{ user: { id: string } }>(`${web}/api/auth/me`).its("body.user.id").then((adminId) => {
      dashboard().then((before) => {
        const overridesBefore = before.overrides.find((row) => row.staff_id === adminId)?.count ?? 0;

        cy.request<{ appointment_types: { appointment_type_id: string }[] }>(`${web}/api/appointment-types`).then(({ body }) => {
          const serviceId = body.appointment_types[0].appointment_type_id;
          cy.request("POST", `${web}/api/doctors`, { full_name: doctorName }).then(({ body: doctor }) => {
            cy.request("POST", `${web}/api/rooms`, { name: `Analytics Room ${unique}` }).then(({ body: room }) => {
              const doctorId = doctor.doctor.doctor_id as string;
              const ids = [doctorId, room.room.room_id, serviceId] as const;
              const ic = uniqueIc();
              // Shift the first digit so each walk-in is a different person (F-07 matches on IC).
              const variant = (step: number) => `${(Number(ic[0]) + step) % 10}${ic.slice(1)}`;
              register(...ids, ic, "Analytics First").then(() => {
                register(...ids, variant(3), "Analytics Second").then(() => {
                  register(...ids, variant(6), "Analytics Third").then(({ body: third }) => {
                    // Call the first patient, then override the third ahead of the second.
                    cy.request("POST", `${web}/api/queue/call-next`, { doctor_id: doctorId, expected_current_ticket_id: null })
                      .its("body.advanced").should("equal", true);
                    const thirdId = third.queue_ticket.ticket_id as string;
                    cy.request<{ waiting_ticket_ids: string[] }>(`${web}/api/queue/emergency-override/preview?ticket_id=${thirdId}`).then(({ body: preview }) => {
                      cy.request("POST", `${web}/api/queue/emergency-override`, {
                        ticket_id: thirdId,
                        reason: "Facial swelling",
                        expected_waiting_ticket_ids: preview.waiting_ticket_ids,
                      });
                    });

                    dashboard().then((after) => {
                      expect(after.kpis.walk_ins.count - before.kpis.walk_ins.count, "walk-ins added").to.equal(3);
                      expect(sundayVisits(after) - sundayVisits(before), "Sunday visits added").to.equal(3);
                      expect(sundayCell(after) - sundayCell(before), "11:00 arrivals added").to.equal(3);
                      expect(after.visits_by_doctor.doctors.find((row) => row.doctor_id === doctorId)?.visits).to.equal(3);
                      const mine = after.overrides.find((row) => row.staff_id === adminId)!;
                      expect(mine.count - overridesBefore, "overrides added").to.equal(1);
                      // The call happened at the mocked 11:00, the same instant the patient arrived.
                      expect(after.kpis.avg_wait.minutes).to.be.a("number");

                      // The page shows the same figures for that day.
                      cy.clock(Date.parse(`${DAY}T03:00:00.000Z`), ["Date"]);
                      cy.visit(`${web}/staff/reports`);
                      cy.get("[data-testid=report-date-button]").should("contain", "Today");
                      cy.get("[data-testid=kpi-walk-ins]").should("contain", String(after.kpis.walk_ins.count));
                      cy.contains("[data-testid=peak-heatmap] tbody tr", "Sunday")
                        .find("td").eq(ELEVEN).should("have.text", String(sundayCell(after)));
                      cy.contains("[data-testid=overrides-card] table tbody tr", mine.name).should("contain", String(mine.count));
                      cy.contains("[data-testid=volume-chart] table tr", "Sun 10 Feb 2030").should("contain", String(sundayVisits(after)));
                    });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
});
