import { adminEmail, adminPassword, signInAsAdmin, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
(adminEmail && adminPassword ? describe : describe.skip)("F-04 Settings: services, end to end", () => {
  it("offers a new service to walk-ins until it is deactivated", () => {
    const name = `Service E2E ${Date.now()}`;

    signInAsAdmin();
    cy.visit(`${web}/staff/settings/services`);
    cy.contains("button", "+ Add service").click();
    cy.get("#service-name").type(name);
    cy.get("#service-duration").select("60");
    cy.contains("dialog button", "Save").click();
    cy.contains('[role="status"]', `${name} added`).should("be.visible");
    cy.contains("tr", name).should("contain", "60 min").and("contain", "Active");

    cy.visit(`${web}/staff/walk-ins`);
    cy.contains("#appointment-type option", name).should("exist");

    cy.visit(`${web}/staff/settings/services`);
    cy.get(`button[aria-label="Deactivate ${name}"]`).click();
    cy.contains("dialog button", "Deactivate").click();
    cy.contains('[role="status"]', `${name} deactivated`).should("be.visible");
    cy.contains("tr", name).should("contain", "Inactive");

    cy.visit(`${web}/staff/walk-ins`);
    cy.get("#appointment-type option").should("have.length.greaterThan", 1);
    cy.contains("#appointment-type option", name).should("not.exist");
  });
});
