import { adminEmail, adminPassword, signInAsAdmin, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
(adminEmail && adminPassword ? describe : describe.skip)("F-03 Admin accounts, end to end", () => {
  it("adds an admin who can sign in until they are deactivated", () => {
    const stamp = Date.now();
    const name = `Admin E2E ${stamp}`;
    const email = `admin.e2e.${stamp}@example.com`;
    const password = `first-password-${stamp}`;

    function signInAsNewAdmin() {
      cy.clearCookies();
      cy.visit(`${web}/login`);
      cy.get("#email").type(email);
      cy.get("#password").type(password, { log: false });
      cy.get("form").submit();
    }

    signInAsAdmin();
    cy.visit(`${web}/staff/settings/admins`);
    cy.contains("button", "+ Add admin").click();
    cy.get("#admin-full_name").type(name);
    cy.get("#admin-email").type(email);
    cy.get("#admin-phone_number").type("0123456789");
    cy.get("#admin-password").type(password, { log: false });
    cy.contains("dialog button", "Add admin").click();
    cy.contains('[role="status"]', `${name} added`).should("be.visible");

    signInAsNewAdmin();
    cy.location("pathname").should("eq", "/staff/compliance");

    cy.clearCookies();
    signInAsAdmin();
    cy.visit(`${web}/staff/settings/admins`);
    cy.get(`button[aria-label="Deactivate ${name}"]`).click();
    cy.contains("dialog button", "Deactivate").click();
    cy.contains('[role="status"]', `${name} deactivated`).should("be.visible");

    signInAsNewAdmin();
    cy.contains("Invalid email or password").should("be.visible");
    cy.location("pathname").should("eq", "/login");
  });
});
