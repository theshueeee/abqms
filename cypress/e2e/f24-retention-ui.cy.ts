// F-24: the inactive patient list. The API is mocked here; retention.integration.test.ts covers the rule.
export {};

const web = "http://localhost:3000";
const row = (n: number, name: string, last_visit: string | null) => ({
  patient_id: `50000000-0000-4000-8000-00000000024${n}`, full_name: name, email: `p${n}@example.com`, phone_number: "0123",
  created_at: "2025-01-02T03:00:00.000Z", last_visit,
});
const lapsed = row(1, "Aiman Hakim", "2025-03-04T05:00:00.000Z");
const never = row(2, "Mei Ling", null);

describe("F-24 inactive patients", () => {
  beforeEach(() => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "s", role: "admin" } } });
  });

  it("lists them and deletes one after confirmation", () => {
    cy.intercept("GET", "/api/patients/inactive", { body: { patients: [lapsed, never], total: 60 } }).as("list");
    cy.visit(`${web}/staff/settings/privacy`);
    cy.wait("@list");
    cy.contains("h2", "Inactive patients (60)").should("be.visible");
    cy.contains("li", "Aiman Hakim").should("contain", "Last visit 4 Mar 2025");
    cy.contains("li", "Mei Ling").should("contain", "No visits, registered 2 Jan 2025");
    cy.contains("Showing the 2 inactive the longest.").should("be.visible");

    cy.intercept("POST", `/api/accounts/${lapsed.patient_id}/erase`, { statusCode: 204 }).as("erase");
    cy.intercept("GET", "/api/patients/inactive", { body: { patients: [never], total: 1 } }).as("reload");
    cy.contains("li", "Aiman Hakim").contains("button", "Delete data").click();
    cy.contains("dialog", "Delete Aiman Hakim’s data?").contains("button", "Delete permanently").click();
    cy.wait("@erase");
    cy.wait("@reload");
    cy.contains("li", "Aiman Hakim").should("not.exist");
    cy.contains("h2", "Inactive patients (1)").should("be.visible");
  });

  it("explains a failure and can try again, and the list can be empty", () => {
    cy.intercept("GET", "/api/patients/inactive", { statusCode: 500, body: { error: "Unable to list inactive patients" } });
    cy.viewport(360, 740);
    cy.visit(`${web}/staff/settings/privacy`);
    cy.contains('[role="alert"]', "Unable to list inactive patients").should("be.visible");
    cy.intercept("GET", "/api/patients/inactive", { body: { patients: [], total: 0 } });
    cy.contains("button", "Try again").click();
    cy.contains("No inactive patients").should("be.visible");
    cy.document().then((page) => expect(page.documentElement.scrollWidth).to.be.at.most(360));
  });
});
