import { consent, adminEmail, adminPassword, signInAsAdmin, uniqueIc, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
// The test API runs at 11:00 clinic time on 10 February 2030; the follow-up goes on the 11th.
(adminEmail && adminPassword ? describe : describe.skip)("F-16 follow-up booking, end to end", () => {
  it("finishes a walk-in, books its follow-up from the queue page and shows it on the schedule", () => {
    const unique = Date.now();
    const doctorName = `Dr Follow ${unique}`;
    const patientName = `Follow Patient ${unique}`;
    cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);
    signInAsAdmin();

    cy.request<{ appointment_types: { appointment_type_id: string }[] }>(`${web}/api/appointment-types`).then(({ body }) => {
      const serviceId = body.appointment_types[0].appointment_type_id;
      cy.request("POST", `${web}/api/doctors`, { full_name: doctorName }).then(({ body: doctor }) => {
        const doctorId: string = doctor.doctor.doctor_id;
        cy.request("POST", `${web}/api/rooms`, { name: `Follow Room ${unique}` }).then(({ body: room }) => {
          cy.request("POST", `${web}/api/walkin/register`, {
            ...consent, full_name: patientName,
            date_of_birth: "1994-03-02",
            gender: "Male",
            home_address: "5 Jalan Kenanga",
            home_state: "Selangor",
            home_office_phone: "0387654321",
            mobile_phone: "0112345678",
            next_of_kin_name: "Ahmad Ali",
            next_of_kin_contact: "0198765432",
            auto_rn: true,
            id_type: "ic",
            id_number: uniqueIc(),
            doctor_id: doctorId,
            room_id: room.room.room_id,
            appointment_type_id: serviceId,
            checkin_method: "manual",
          }).then(({ body: walkIn }) => {
            const number: string = walkIn.queue_ticket.queue_number;

            cy.visit(`${web}/staff/queue`);
            cy.get("select").select(doctorName);
            cy.contains("button", `Call ${number}`).click();
            cy.contains("button", `Finish ${number}`).click();
            cy.contains("section", "Completed").contains("button", "Book follow-up").click();

            cy.get('[data-cy="follow-up-patient"]').should("contain", patientName);
            cy.get("#booking-doctor").should("have.value", doctorId);
            cy.get("#booking-date").should("have.value", "2030-02-11");
            cy.get("#booking-time option").should("have.length.greaterThan", 1);
            cy.get("#booking-time").select("14:30");
            cy.contains("button", "Confirm Booking").click();
            cy.contains('[role="status"]', `Booked a follow-up for ${patientName} with ${doctorName}`).should("be.visible");

            cy.visit(`${web}/staff/schedule?date=2030-02-11`);
            cy.get(`[data-cy="schedule-row"][data-doctor-id="${doctorId}"]`)
              .contains('[data-cy="appointment-card"]', patientName)
              .find('[data-cy="follow-up-tag"]')
              .should("have.text", "Follow-up");
          });
        });
      });
    });
  });
});
