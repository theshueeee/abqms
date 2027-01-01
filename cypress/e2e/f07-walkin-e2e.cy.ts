import {
  consent,
  adminEmail,
  adminPassword,
  fillRequiredFields,
  openFormAsAdmin,
  uniqueIc,
  web,
} from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
const pmApiUrl = Cypress.env("PM_API_URL") as string | undefined;

type Ticket = {
  queue_number: string;
  queue_status: string;
  checkin_method: string;
  is_checkin_verified: boolean;
  patient_id: string;
  doctor_id: string;
  room_id: string;
  booking_channel: string;
  appointment_status: string;
};

function submit() {
  cy.intercept("POST", "/api/walkin/register").as("register");
  cy.contains("button", "Save & Add to Queue").click();
  return cy.wait("@register").its("response");
}

function expectTicketShownAndStored(expected: Partial<Ticket>) {
  submit().then((response) => {
    expect(response!.statusCode).to.equal(201);
    const { ticket_id, queue_number } = response!.body.queue_ticket;
    cy.contains("h2", "Walk-in registered").should("be.visible");
    cy.contains(queue_number).should("be.visible");
    cy.task<Ticket>("findQueueTicket", ticket_id).should("deep.include", {
      queue_number,
      queue_status: "waiting",
      booking_channel: "walk_in",
      appointment_status: "checked_in",
      ...expected,
    });
  });
}

(adminEmail && adminPassword ? describe : describe.skip)("F-07 walk-in registration, end to end", () => {
  beforeEach(openFormAsAdmin);

  it("registers a manual walk-in and stores its queue ticket", () => {
    fillRequiredFields("Manual E2E Patient");
    cy.get("#id-number").type(uniqueIc());
    expectTicketShownAndStored({ checkin_method: "manual", is_checkin_verified: false });
  });

  it("reads the ID number from an image and registers the verified patient", () => {
    cy.get("#id-image").selectFile("cypress/fixtures/sample-id.png", { force: true });
    cy.contains("ID number detected", { timeout: 40000 }).should("be.visible");
    cy.get("#id-number").should("have.value", "950410141234");
    cy.contains("I verified the detected ID number against the document").find("input").check();
    fillRequiredFields("Scanned E2E Patient");
    expectTicketShownAndStored({ checkin_method: "ocr", is_checkin_verified: true });
  });

  it("falls back to manual entry when the image cannot be read", () => {
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.from("not an image"),
      fileName: "broken.png",
      mimeType: "image/png",
    }, { force: true });
    cy.contains("Enter the ID details manually to continue.", { timeout: 40000 }).should("be.visible");
    fillRequiredFields("Fallback E2E Patient");
    cy.get("#id-number").type(uniqueIc());
    expectTicketShownAndStored({ checkin_method: "manual", is_checkin_verified: false });
  });

  it("shows the refusal and keeps the form when registering in the afternoon", () => {
    expect(pmApiUrl, "PM_API_URL").to.be.a("string");
    fillRequiredFields("Afternoon E2E Patient");
    cy.get("#id-number").type(uniqueIc());
    // A second API instance on the same database runs with an afternoon clock.
    cy.intercept("POST", "/api/walkin/register", (request) => {
      request.url = `${pmApiUrl}/api/walkin/register`;
    }).as("pmRegister");
    cy.contains("button", "Save & Add to Queue").click();
    cy.wait("@pmRegister").its("response.statusCode").should("eq", 409);
    cy.contains('[role="alert"]', "AM mode only").should("be.visible");
    cy.get("#full-name").should("have.value", "Afternoon E2E Patient");
  });

  it("refuses a signed-in patient and sends them to the patient portal", () => {
    const email = `walkin-e2e-${Date.now()}@example.com`;
    const password = "correct horse battery staple";
    cy.clearCookies();
    cy.request("POST", `${web}/api/auth/signup`, {
      ...consent, full_name: "Portal Patient", email, phone_number: "0123456789", date_of_birth: "1998-01-01", password,
    });
    cy.request("POST", `${web}/api/auth/login`, { email, password });
    cy.request({ method: "POST", url: `${web}/api/walkin/register`, body: {}, failOnStatusCode: false })
      .its("status").should("eq", 403);
    cy.visit(`${web}/staff/walk-ins`);
    cy.location("pathname").should("eq", "/patient/dashboard");
  });
});
