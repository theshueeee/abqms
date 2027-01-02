// F-23: My Data and deleting a patient. The API is mocked here; my-data.integration.test.ts covers the deletion itself.
export {};

const web = "http://localhost:3000";
const myData = {
  full_name: "Aiman Hakim", email: "aiman@example.com", phone_number: "0123456789", date_of_birth: "1990-05-05T00:00:00.000Z",
  title: null, gender: "Male", nationality: null, registration_no: "RN-1", registration_date: null, is_external_patient: false, referred_by: null,
  last_known_id_type: "ic", last_known_id_number: "900505101234", use_parent_id_number: false,
  home_address: "1 Jalan Satu", home_postcode: null, home_city: "Kajang", home_state: null, home_office_phone: null, mobile_phone: null,
  matric_no: null, year_of_study: null, faculty: null, account_status: "flagged", suspension_reason: "3 no-shows",
  privacy_notice_version: "2027-01-01", privacy_consent_at: "2027-01-01T03:00:00.000Z", consent_guardian_name: null, ai_consent_at: null,
  created_at: "2026-12-01T03:00:00.000Z", next_of_kin: { name: "Siti", relationship: "Mother", contact: "0198765432", email: null, address: null },
};

function openMyData() {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "p", role: "patient", consent_required: false, guardian_required: false } } });
  cy.intercept("GET", "/api/patients/me", { body: { patient: myData } }).as("load");
  cy.visit(`${web}/patient/my-data`);
  cy.wait("@load");
}

describe("F-23 My Data", () => {
  it("shows everything the clinic holds, and prints it", () => {
    openMyData();
    cy.get('nav[aria-label="Patient navigation"] [aria-current="page"]').should("contain", "My Data");
    for (const text of ["Aiman Hakim", "5 May 1990", "1 Jalan Satu, Kajang", "Siti", "IC 900505101234", "RN-1", "Under review", "3 no-shows"]) {
      cy.contains("dd", text).should("be.visible");
    }
    cy.contains("dt", "Faculty").should("not.exist");
    cy.window().then((page) => cy.stub(page, "print").as("print"));
    cy.contains("button", "Print or save a copy").click();
    cy.get("@print").should("have.been.calledOnce");
  });

  it("sends only what changed", () => {
    openMyData();
    cy.contains("button", "Edit my details").click();
    cy.get("#phone_number").clear().type("0111111111");
    cy.get("#home_city").clear();
    cy.intercept("PATCH", "/api/patients/me", { body: { patient: { ...myData, phone_number: "0111111111", home_city: null } } }).as("save");
    cy.contains("button", "Save changes").click();
    cy.wait("@save").its("request.body").should("deep.equal", { phone_number: "0111111111", home_city: "" });
    cy.contains('[role="status"]', "Your details were saved.").should("be.visible");
    cy.contains("dd", "0111111111").should("be.visible");
  });

  it("asks for the password to change the email, and can remove the next of kin", () => {
    openMyData();
    cy.contains("button", "Edit my details").click();
    cy.get("#password").should("not.exist");
    cy.get("#email").clear().type("new@example.com");
    cy.get("#password").type("wrong password");
    for (const id of ["kin_name", "kin_contact", "kin_relationship"]) cy.get(`#${id}`).clear();
    cy.intercept("PATCH", "/api/patients/me", { statusCode: 403, body: { error: "Your current password is not correct" } }).as("save");
    cy.contains("button", "Save changes").click();
    cy.wait("@save").its("request.body").should("deep.equal", { email: "new@example.com", current_password: "wrong password", next_of_kin: null });
    cy.contains('[role="alert"]', "Your current password is not correct").should("be.visible");
    cy.get("#email").should("have.value", "new@example.com");
  });

  it("turns AI consent on", () => {
    openMyData();
    cy.get("#ai-consent").should("not.be.checked");
    cy.intercept("PUT", "/api/patients/me/ai-consent", { statusCode: 204 }).as("choice");
    cy.intercept("GET", "/api/patients/me", { body: { patient: { ...myData, ai_consent_at: "2027-01-01T03:00:00.000Z" } } });
    cy.get("#ai-consent").click();
    cy.wait("@choice").its("request.body").should("deep.equal", { ai_consent: true });
    cy.get("#ai-consent").should("be.checked");
  });

  it("deletes the account only after the password is confirmed", () => {
    openMyData();
    cy.contains("button", "Delete my account").click();
    cy.get("#delete-password").type("wrong password");
    cy.intercept("POST", "/api/patients/me/erase", { statusCode: 403, body: { error: "Your current password is not correct" } }).as("refused");
    cy.contains("button", "Permanently delete").click();
    cy.wait("@refused");
    cy.contains('[role="alert"]', "not correct").should("be.visible");
    cy.intercept("POST", "/api/patients/me/erase", { statusCode: 204 }).as("erase");
    cy.contains("button", "Permanently delete").click();
    cy.wait("@erase").its("request.body").should("deep.equal", { password: "wrong password" });
    cy.location("pathname").should("eq", "/login");
  });

  it("fits a phone screen", () => {
    cy.viewport(320, 640);
    openMyData();
    cy.contains("button", "Edit my details").click();
    cy.document().then((page) => expect(page.documentElement.scrollWidth).to.be.at.most(320));
  });
});

describe("F-23 staff deletion", () => {
  const patient = { patient_id: "50000000-0000-4000-8000-000000000023", full_name: "Aiman Hakim", email: "a@example.com", phone_number: "0123", date_of_birth: "1990-05-05", account_status: "suspended", id_type: "ic", id_last4: "1234" };

  it("finds a patient and deletes their data after confirmation", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "s", role: "admin" } } });
    cy.intercept("GET", "/api/patients/inactive", { body: { patients: [], total: 0 } });
    cy.intercept("GET", "/api/patients/search*", { body: { patients: [patient] } }).as("search");
    cy.visit(`${web}/staff/settings/privacy`);
    cy.contains('nav[aria-label="Settings sections"] a', "Patient privacy").should("have.attr", "aria-current", "page");
    cy.get("#privacy-search").type("Aiman{enter}");
    cy.wait("@search").its("request.query").should("deep.equal", { q: "Aiman" });
    cy.contains("li", "ID ending 1234").contains("button", "Delete data").click();
    cy.intercept("POST", `/api/accounts/${patient.patient_id}/erase`, { statusCode: 409, body: { error: "This patient is in today's queue. Try again after the visit." } }).as("busy");
    cy.contains("dialog button", "Delete permanently").click();
    cy.wait("@busy");
    cy.contains('dialog [role="alert"]', "in today's queue").should("be.visible");
    cy.intercept("POST", `/api/accounts/${patient.patient_id}/erase`, { statusCode: 204 }).as("erase");
    cy.contains("dialog button", "Delete permanently").click();
    cy.wait("@erase");
    cy.get("dialog").should("not.exist");
    cy.contains('[role="status"]', "personal data was deleted").should("be.visible");
    cy.contains("li", "ID ending 1234").should("not.exist");
  });
});
