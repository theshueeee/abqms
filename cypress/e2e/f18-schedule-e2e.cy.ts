import { consent, adminEmail, adminPassword, signInAsAdmin, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
// The test API runs at 11:00 clinic time on 10 February 2030, so that afternoon is still open.
const DAY = "2030-02-10";
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+08:00`).toISOString();

(adminEmail && adminPassword ? describe : describe.skip)("F-18 staff schedule, end to end", () => {
  it("books a patient from a cell and blocks another cell", () => {
    const unique = Date.now();
    const patientName = `Schedule Patient ${unique}`;
    const doctorName = `Dr Schedule ${unique}`;
    cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);

    // Signing up starts a patient session; signing in as admin below replaces it.
    cy.request("POST", `${web}/api/auth/signup`, {
      ...consent, full_name: patientName,
      email: `schedule-${unique}@example.com`,
      phone_number: "0123456789",
      date_of_birth: "1992-06-01",
      password: "correct horse battery staple",
    });
    signInAsAdmin();

    cy.request("POST", `${web}/api/doctors`, { full_name: doctorName }).then(({ body }) => {
      const doctorId: string = body.doctor.doctor_id;
      cy.visit(`${web}/staff/schedule?date=${DAY}`);
      const row = `[data-cy="schedule-row"][data-doctor-id="${doctorId}"]`;
      cy.get(row).should("contain", doctorName);

      // Book: the card appears in that doctor's row.
      cy.get(`${row} button[aria-label="Book or block ${doctorName}, 2:30 PM"]`).click();
      cy.contains('[role="menuitem"]', "Book appointment").click();
      cy.get("#booking-patient").type(patientName);
      cy.contains('[data-cy="patient-option"]', patientName).click();
      cy.get("#booking-time").should("have.value", "14:30");
      cy.contains("button", "Confirm Booking").should("be.enabled").click();
      cy.contains('[role="status"]', `Booked ${patientName} with ${doctorName} at 2:30 PM`).should("be.visible");
      cy.get(row).find('[data-cy="appointment-card"]').should("contain", patientName).and("contain", "Confirmed");

      // Block: the cell turns grey and the slot leaves availability.
      cy.get(`${row} button[aria-label="Book or block ${doctorName}, 4:00 PM"]`).click();
      cy.contains('[role="menuitem"]', "Block time").click();
      cy.get("#time-off-reason").type("Dept Meeting");
      cy.contains("dialog button", "Save").click();
      cy.contains('[role="status"]', `Time off added for ${doctorName}`).should("be.visible");
      cy.get(row).find('[data-cy="block-bar"]').should("have.text", "Dept Meeting");

      cy.request<{ appointment_types: { appointment_type_id: string }[] }>(`${web}/api/appointment-types`).then(({ body: types }) => {
        const query = `date=${DAY}&doctor_id=${doctorId}&appointment_type_id=${types.appointment_types[0].appointment_type_id}`;
        cy.request<{ slots: { scheduled_datetime: string }[] }>(`${web}/api/appointments/availability?${query}`).then(({ body: availability }) => {
          const times = availability.slots.map((entry) => entry.scheduled_datetime);
          expect(times).not.to.include(at("16:00"));
          expect(times).not.to.include(at("14:30"));
        });
      });
    });
  });
});
