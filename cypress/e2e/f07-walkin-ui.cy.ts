const doctor = {
  staff_id: "20000000-0000-4000-8000-000000000001",
  full_name: "General Clinic Doctor",
};

const appointmentType = {
  appointment_type_id: "10000000-0000-4000-8000-000000000001",
  appointment_type: "General Checkup",
};

const queueTicket = {
  ticket_id: "30000000-0000-4000-8000-000000000001",
  queue_number: "B-001",
};

function stubWalkinPage() {
  cy.intercept("GET", "/api/auth/me", {
    statusCode: 200,
    body: { user: { id: "1", role: "dental_assistant" } },
  });
  cy.intercept("GET", "/api/doctors", { statusCode: 200, body: { doctors: [doctor] } });
  cy.intercept("GET", "/api/appointment-types", {
    statusCode: 200,
    body: { appointment_types: [appointmentType] },
  });
}

function fillWalkinDetails(enterIdNumber = true) {
  cy.get("#full-name").type("Ahmad bin Abdullah");
  cy.get("#phone-number").type("0123456789");
  if (enterIdNumber) cy.get("#id-number").clear().type("950101145123");
  cy.get("#doctor").select(doctor.staff_id);
  cy.get("#appointment-type").select(appointmentType.appointment_type_id);
}

describe("F-07 staff walk-in registration", () => {
  it("registers manual details and displays the returned queue number", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 201,
      body: { appointment: { appointment_id: "40000000-0000-4000-8000-000000000001" }, queue_ticket: queueTicket },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.contains("h1", "Walk-In Registration").should("be.visible");
    fillWalkinDetails();
    cy.contains("button", "Save & Add to Queue").click();

    cy.wait("@registerWalkin").its("request.body").should("deep.include", {
      doctor_staff_id: doctor.staff_id,
      appointment_type_id: appointmentType.appointment_type_id,
      full_name: "Ahmad bin Abdullah",
      phone_number: "0123456789",
      id_type: "ic",
      id_number: "950101145123",
      checkin_method: "manual",
      is_checkin_verified: false,
    });
    cy.contains("h2", "Walk-in registered").should("be.visible");
    cy.contains("B-001").should("be.visible");
  });

  it("sends an ID image as multipart data and uses the detected number", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/ocr", (request) => {
      expect(request.headers["content-type"]).to.include("multipart/form-data");
      request.reply({
        statusCode: 200,
        body: { parsed_fields: { id_type: "ic", id_number: "950101145123" }, image_retained: false },
      });
    }).as("readId");
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 201,
      body: { appointment: { appointment_id: "40000000-0000-4000-8000-000000000001" }, queue_ticket: queueTicket },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.from("sample image"),
      fileName: "id.png",
      mimeType: "image/png",
    }, { force: true });
    cy.wait("@readId");
    cy.contains("ID number detected").should("be.visible");
    cy.get("#id-number").should("have.value", "950101145123");
    cy.contains("I verified the detected ID number against the document").find("input").check();
    fillWalkinDetails(false);
    cy.get("#id-number").should("have.value", "950101145123");
    cy.contains("button", "Save & Add to Queue").click();
    cy.wait("@registerWalkin").its("request.body").should("deep.include", {
      checkin_method: "ocr",
      is_checkin_verified: true,
    });
    cy.contains("B-001").should("be.visible");
  });

  it("keeps manual entry available when OCR fails", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/ocr", {
      statusCode: 502,
      body: { error: "OCR unavailable", fallback_required: true },
    });
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 201,
      body: { appointment: { appointment_id: "40000000-0000-4000-8000-000000000001" }, queue_ticket: queueTicket },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.from("sample image"),
      fileName: "id.png",
      mimeType: "image/png",
    }, { force: true });
    cy.contains("OCR unavailable").should("be.visible");
    cy.contains("Enter the ID details manually to continue.").should("be.visible");
    cy.get("#id-number").should("be.enabled").type("950101145123");
    fillWalkinDetails();
    cy.contains("button", "Save & Add to Queue").click();
    cy.wait("@registerWalkin").its("request.body").should("deep.include", {
      checkin_method: "manual",
      is_checkin_verified: false,
    });
  });

  it("rejects unsupported image types without blocking manual entry", () => {
    stubWalkinPage();
    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.from("not an image"),
      fileName: "id.txt",
      mimeType: "text/plain",
    }, { force: true });

    cy.contains("Choose a JPG or PNG image.").should("be.visible");
    cy.get("#id-number").should("be.enabled");
  });

  it("rejects images larger than the API upload limit", () => {
    stubWalkinPage();
    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.alloc(5 * 1024 * 1024 + 1),
      fileName: "large-id.png",
      mimeType: "image/png",
    }, { force: true });

    cy.contains("The image must be 5 MB or smaller.").should("be.visible");
    cy.get("#id-number").should("be.enabled");
  });

  it("preserves entered details when the API refuses PM registration", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 409,
      body: { error: "Walk-in registration is available in AM mode only" },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    fillWalkinDetails();
    cy.contains("button", "Save & Add to Queue").click();

    cy.wait("@registerWalkin");
    cy.contains('[role="alert"]', "Walk-in registration is available in AM mode only").should("be.visible");
    cy.get("#full-name").should("have.value", "Ahmad bin Abdullah");
  });

  it("keeps the form usable without horizontal overflow on mobile", () => {
    stubWalkinPage();
    cy.viewport(390, 844);
    cy.visit("http://localhost:3000/staff/walk-ins");

    cy.contains("h1", "Walk-In Registration").should("be.visible");
    cy.get("#full-name").should("be.visible");
    cy.get("#doctor").should("be.visible");
    cy.document().its("documentElement.scrollWidth").should("be.lte", 390);
  });
});
