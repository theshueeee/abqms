import { consent, adminEmail, adminPassword, signInAsAdmin, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
// The test API runs at 11:00 clinic time on 10 February 2030.
(adminEmail && adminPassword ? describe : describe.skip)("F-19 suspension mediation, end to end", () => {
  it("BR-02 breach → flagged → suspend → keep suspended → warn → the patient can book", () => {
    const unique = Date.now();
    const patientName = `Mediation Patient ${unique}`;
    const email = `mediation-${unique}@example.com`;
    const password = "a-long-patient-password";
    const slot = (hour: number, minute: number) => new Date(Date.UTC(2030, 1, 20, hour - 8, minute)).toISOString();

    cy.request("POST", `${web}/api/auth/login`, { email: adminEmail, password: adminPassword });
    cy.request("POST", `${web}/api/doctors`, { full_name: `Dr Mediation ${unique}` }).then(({ body }) => {
      const doctorId: string = body.doctor.doctor_id;
      cy.request("POST", `${web}/api/auth/signup`, {
        ...consent, full_name: patientName,
        email,
        phone_number: "0123456789",
        date_of_birth: "1990-05-05",
        password,
      });
      cy.request("POST", `${web}/api/auth/login`, { email, password });
      cy.request("POST", `${web}/api/appointments`, { scheduled_datetime: slot(12, 0), doctor_id: doctorId }).then(({ body: booked }) => {
        const appointmentId: string = booked.appointment.appointment_id;
        // Five reschedules use the BR-02 budget; the sixth is refused and flags the account.
        const times: [number, number][] = [[12, 30], [13, 0], [13, 30], [14, 0], [14, 30]];
        for (const [hour, minute] of times) {
          cy.request("PATCH", `${web}/api/appointments/${appointmentId}/reschedule`, { scheduled_datetime: slot(hour, minute) });
        }
        cy.request({
          method: "PATCH",
          url: `${web}/api/appointments/${appointmentId}/reschedule`,
          body: { scheduled_datetime: slot(15, 0) },
          failOnStatusCode: false,
        }).its("status").should("eq", 409);
      });

      signInAsAdmin();
      cy.get('[role="tab"]').contains("Flagged").click();
      cy.get('input[type="search"]').type(patientName);
      cy.contains("tr", patientName).should("contain", "5 reschedules").and("contain", "System flagged").click();

      const panel = () => cy.get('[role="dialog"]');
      panel().contains("Status: Flagged");
      panel().contains("Flagged automatically");
      panel().contains("BR-02 reschedule limit exceeded");

      cy.get("#mediation-notes").type("Six reschedule attempts in a week.");
      cy.contains("button", "Suspend Account").click();
      cy.get('[role="alertdialog"]').contains("button", "Confirm").click();
      cy.contains('[role="status"]', `Account suspended: ${patientName}`);
      panel().contains("Status: Suspended");

      cy.get("#mediation-notes").type("Left a voicemail.");
      cy.contains("button", "Keep Suspended").click();
      cy.contains('[role="status"]', `Suspension kept for ${patientName}`);
      panel().contains("ol li", "Kept suspended").should("contain", "Left a voicemail.");

      cy.get("#mediation-notes").type("Patient agreed to book carefully.");
      cy.contains("button", "Issue Warning").click();
      cy.get('[role="alertdialog"]').contains("button", "Confirm").click();
      cy.contains('[role="status"]', `Warning issued to ${patientName}`);
      panel().contains("Status: Warned");
      panel().contains("No action needed. Showing history only.");

      cy.get('[aria-label="Close review"]').click();
      cy.get('[role="tab"]').contains("Warned").click();
      cy.contains("tr", patientName).should("contain", `Warned by`);

      cy.request("POST", `${web}/api/auth/login`, { email, password });
      cy.request("POST", `${web}/api/appointments`, {
        scheduled_datetime: new Date(Date.UTC(2030, 1, 21, 5, 0)).toISOString(),
        doctor_id: doctorId,
      }).its("status").should("eq", 201);
    });
  });
});
