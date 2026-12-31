// Patients can sign out from the shared patient navigation, on desktop and mobile.
const web = "http://localhost:3000";

describe("Patient sign out", () => {
  function visitRecords() {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient-id", role: "patient" } } });
    cy.intercept("GET", "/api/patients/me/records", { body: { records: [] } });
    cy.visit(`${web}/patient/records`);
  }

  for (const [name, width, height] of [["desktop", 1280, 800], ["mobile", 390, 844], ["small mobile", 320, 568]] as const) {
    it(`signs out through the API on ${name}`, () => {
      cy.viewport(width, height);
      visitRecords();
      cy.intercept("POST", "/api/auth/logout", { statusCode: 204 }).as("logout");
      cy.get('button:visible').filter(':contains("Sign out"), [aria-label="Sign out"]').should("have.length", 1);
      cy.document().should((document) => {
        expect(document.documentElement.scrollWidth).to.be.at.most(width);
      });
      cy.screenshot(`patient-sign-out-${width}`, { capture: "viewport" });
      cy.get('button:visible').filter(':contains("Sign out"), [aria-label="Sign out"]').click();
      cy.wait("@logout");
      cy.location("pathname").should("eq", "/login");
    });
  }

  it("goes to login when the session has already ended", () => {
    visitRecords();
    cy.intercept("POST", "/api/auth/logout", { statusCode: 401, body: { error: "Unauthorized" } });
    cy.get('button:visible').filter(':contains("Sign out"), [aria-label="Sign out"]').click();
    cy.location("pathname").should("eq", "/login");
  });

  it("stays on the page when sign-out fails", () => {
    visitRecords();
    cy.intercept("POST", "/api/auth/logout", { statusCode: 500, body: { error: "Unavailable" } });
    cy.get('button:visible').filter(':contains("Sign out"), [aria-label="Sign out"]').click();
    cy.contains('[role="alert"]', "Unable to sign out.").should("be.visible");
    cy.location("pathname").should("eq", "/patient/records");
  });
});
