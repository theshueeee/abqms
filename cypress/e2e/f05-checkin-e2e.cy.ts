import { consent, adminEmail, adminPassword, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
const pmApiUrl = Cypress.env("PM_API_URL") as string | undefined;
const password = "correct horse battery staple";

(adminEmail && adminPassword ? describe : describe.skip)("F-05 check-in, end to end", () => {
  it("checks a booked patient in at the start time and shows their ticket", () => {
    expect(pmApiUrl, "PM_API_URL").to.be.a("string");
    const unique = Date.now();
    const email = `checkin-e2e-${unique}@example.com`;

    cy.request("POST", `${web}/api/auth/login`, { email: adminEmail, password: adminPassword });
    cy.request("POST", `${web}/api/doctors`, { full_name: `Dr Checkin ${unique}` }).then(({ body }) => {
      cy.clearCookies();
      cy.request("POST", `${web}/api/auth/signup`, {
        ...consent, full_name: "Check-in E2E Patient", email, phone_number: "0112345678", date_of_birth: "1996-05-12", password,
      }).then(({ body: signup }) => {
        cy.clearCookies();
        cy.request("POST", `${web}/api/auth/login`, { email: adminEmail, password: adminPassword });
        // 1:00 PM on the test day, booked through the morning API. That day is a Sunday, which only staff
        // can book (FR-BOOK-12).
        cy.request("POST", `${web}/api/appointments`, {
          scheduled_datetime: "2030-02-10T05:00:00.000Z",
          doctor_id: body.doctor.doctor_id,
          patient_id: signup.user.id,
        });
      });
    });
    cy.clearCookies();
    cy.clock(Date.UTC(2030, 1, 10, 5), ["Date"]);
    cy.visit(`${web}/login`);
    cy.get("#email").type(email);
    cy.get("#password").type(password, { log: false });
    cy.get("form").submit();

    // Only the check-in goes to the second API, whose clock is exactly 1:00 PM.
    cy.intercept("POST", "/api/appointments/*/checkin", (request) => {
      request.url = `${pmApiUrl}${new URL(request.url).pathname}`;
    }).as("checkin");
    cy.contains("button", "Check in").click();
    cy.wait("@checkin").its("response.statusCode").should("eq", 200);
    cy.contains("You're checked in.").should("be.visible");
    cy.contains("a", "View live queue").click();
    cy.location("pathname").should("eq", "/patient/queue");
    cy.contains("section", "Your Ticket").should("contain", "B-001");
  });
});
