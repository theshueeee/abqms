import { consent, adminEmail, adminPassword, signInAsAdmin, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
// The test API runs at 11:00 clinic time on 10 February 2030.
(adminEmail && adminPassword ? describe : describe.skip)("F-19 suspension mediation, end to end", () => {
  it("late cancellations → suggested → suspend → unsuspend → the patient can book", () => {
    const unique = Date.now();
    const patientName = `Mediation Patient ${unique}`;
    const email = `mediation-${unique}@example.com`;
    const password = "a-long-patient-password";
    const slot = (hour: number, minute: number) => new Date(Date.UTC(2030, 1, 10, hour - 8, minute)).toISOString();

    cy.request("POST", `${web}/api/auth/login`, { email: adminEmail, password: adminPassword });
    cy.request("POST", `${web}/api/doctors`, { full_name: `Dr Mediation ${unique}` }).then(({ body }) => {
      const doctorId: string = body.doctor.doctor_id;
      cy.request("POST", `${web}/api/auth/signup`, {
        ...consent, full_name: patientName,
        email,
        phone_number: "0123456789",
        date_of_birth: "1990-05-05",
        password,
      }).then(({ body: signup }) => {
        // The test day is a Sunday, which only staff can book (FR-BOOK-12).
        cy.request("POST", `${web}/api/auth/login`, { email: adminEmail, password: adminPassword });
        // Cancelling a visit less than 24 hours ahead is a late cancellation; three make a suggestion.
        cy.request(`${web}/api/cancellation-reasons`).then(({ body: { cancellation_reasons: reasons } }) => {
          for (const hour of [13, 14, 15]) {
            cy.request("POST", `${web}/api/appointments`, { scheduled_datetime: slot(hour, 0), doctor_id: doctorId, patient_id: signup.user.id }).then(({ body: booked }) => {
              cy.request("PATCH", `${web}/api/appointments/${booked.appointment.appointment_id}/cancel`, { cancellation_reason_id: reasons[0].reason_id });
            });
          }
        });
      });
      cy.clearCookies();

      signInAsAdmin();
      cy.get('input[type="search"]').type(patientName);
      cy.contains("tr", patientName).should("contain", "3 late cancellations").and("contain", "Medium concern").click();

      const panel = () => cy.get('[role="dialog"]');
      cy.contains("button", "Suspend Account").click();
      cy.get('[role="alertdialog"]').contains("button", "Confirm").click();
      cy.contains('[role="status"]', `Account suspended: ${patientName}`);
      panel().contains("Status: Suspended");

      cy.contains("button", "Unsuspend Account").click();
      cy.contains('[role="status"]', `Account unsuspended: ${patientName}`);
      panel().contains("Status: Active");
      panel().contains("No action needed. Showing history only.");

      cy.request("POST", `${web}/api/auth/login`, { email, password });
      cy.request("POST", `${web}/api/appointments`, {
        scheduled_datetime: new Date(Date.UTC(2030, 1, 21, 5, 0)).toISOString(),
        doctor_id: doctorId,
      }).its("status").should("eq", 201);
    });
  });
});
