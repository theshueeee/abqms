// F-21: the privacy notice and consent. The API is mocked here.
export {};

const web = "http://localhost:3000";
const version = "2027-01-01";

function fillSignup(dateOfBirth = "1998-01-01") {
  cy.get("#fullName").type("Privacy Patient");
  cy.get("#email").type("privacy@example.com");
  cy.get("#phone").type("0123456789");
  cy.get("#dateOfBirth").type(dateOfBirth);
  cy.get("#password").type("correct horse battery staple");
  cy.get("#confirmPassword").type("correct horse battery staple");
}

describe("F-21 privacy notice and consent", () => {
  it("shows the notice in English and Malay without signing in", () => {
    cy.visit(`${web}/login`);
    cy.contains("a", "Privacy Notice").click();
    cy.location("pathname").should("eq", "/privacy");
    for (const [lang, sections] of [
      ["en", ["What we collect", "Who receives it", "Your rights", "How long we keep it"]],
      ["ms", ["Data yang kami kumpul", "Pihak yang menerima data", "Hak anda", "Tempoh penyimpanan"]],
    ] as const) {
      for (const title of sections) cy.contains(`article[lang="${lang}"] h3`, title).should("exist");
    }
    cy.contains(`Version`).should("contain", version);
  });

  it("refuses signup until the patient agrees, and keeps AI consent separate", () => {
    cy.intercept("POST", "/api/auth/signup", cy.spy().as("early"));
    cy.visit(`${web}/register`);
    fillSignup();
    cy.get("#privacy-consent").should("not.be.checked");
    cy.get("#ai-consent").should("not.be.checked");
    cy.get("button[type=submit]").click();
    cy.contains('[role="alert"]', "Agree to the Privacy Notice").should("be.visible");
    cy.get("@early").should("not.have.been.called");

    cy.intercept("POST", "/api/auth/signup", { statusCode: 201, body: { user: { role: "patient" } } }).as("signup");
    cy.get("#privacy-consent").check();
    cy.get("button[type=submit]").click();
    cy.wait("@signup").its("request.body").should((body) => {
      expect(body).to.include({ privacy_consent: true, privacy_notice_version: version, ai_consent: false });
      expect(body).not.to.have.property("consent_guardian_name");
    });
  });

  it("asks for a guardian when the patient is under 18", () => {
    cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);
    cy.intercept("POST", "/api/auth/signup", { statusCode: 201, body: { user: { role: "patient" } } }).as("signup");
    cy.visit(`${web}/register`);
    fillSignup("2012-02-11");
    cy.get("#privacy-consent").check();
    cy.get("#ai-consent").check();
    cy.get("button[type=submit]").click();
    cy.contains('[role="alert"]', "parent or guardian").should("be.visible");
    cy.get("#guardian-name").type("Parent Name");
    cy.get("button[type=submit]").click();
    cy.wait("@signup").its("request.body").should("include", { consent_guardian_name: "Parent Name", ai_consent: true });
  });

  it("asks an existing patient once before opening the portal", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "p", role: "patient", consent_required: true, guardian_required: false } } });
    cy.intercept("GET", "/api/patients/me/records", { body: { records: [] } }).as("records");
    cy.intercept("POST", "/api/patients/me/consent", { statusCode: 500, body: { error: "Unable to save your consent" } }).as("failed");
    cy.visit(`${web}/patient/records`);
    cy.contains("h2", "Your privacy").should("be.visible");
    cy.get("nav").should("not.exist");
    cy.get("#privacy-consent").check();
    cy.contains("button", "Continue").click();
    cy.wait("@failed");
    cy.contains('[role="alert"]', "Unable to save your consent").should("be.visible");

    cy.intercept("POST", "/api/patients/me/consent", { statusCode: 204 }).as("save");
    cy.contains("button", "Continue").click();
    cy.wait("@save").its("request.body").should("deep.equal", { privacy_consent: true, privacy_notice_version: version, ai_consent: false });
    cy.wait("@records");
    cy.contains("h2", "Your privacy").should("not.exist");
  });

  it("replaces the AI button when the patient has not agreed", () => {
    const patient = { patient_id: "50000000-0000-4000-8000-000000000021", full_name: "Aiman Hakim", ic_number: null, phone_number: "0123", email: "a@example.com", account_status: "active" };
    const signals = { late_cancellations: 0, no_shows: 3, reschedules: 0, strongest: "no_shows", window_days: 90 };
    const shared = { patient, review_status: "active", signals, concern: "high" };
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "s", role: "admin" } } });
    cy.intercept("GET", "/api/accounts/review*", {
      body: { items: [{ ...shared, last_action: null }], counts: { all: 0, suggested: 1, flagged: 0, suspended: 0, warned: 0 }, page: 1, page_size: 10, total: 1, ai: { enabled: true, decided: 0, followed: 0 } },
    });
    cy.intercept("GET", `/api/accounts/${patient.patient_id}/timeline`, { body: { ...shared, suggested: true, ai_consent: false, ai_summary: null, events: [] } });
    cy.visit(`${web}/staff/compliance`);
    cy.contains("tr", "Aiman Hakim").click();
    cy.get('section[aria-label="AI summary"]').should("contain", "Patient has not agreed to AI summaries").find("button").should("not.exist");
    cy.contains("button", "Flag account").should("be.enabled");
  });

  it("fits a phone screen", () => {
    cy.viewport(390, 844);
    for (const path of ["/privacy", "/register"]) {
      cy.visit(`${web}${path}`);
      cy.document().then((page) => expect(page.documentElement.scrollWidth).to.be.at.most(390));
    }
  });
});
