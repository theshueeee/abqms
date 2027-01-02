// Shared by the end-to-end specs that sign in as an admin and use the walk-in form.
export const web = "http://localhost:3000";
export const adminEmail = Cypress.env("ADMIN_EMAIL") as string | undefined;
export const adminPassword = Cypress.env("ADMIN_PASSWORD") as string | undefined;

/** F-21: every signup and walk-in registration must carry consent to the current notice. */
export const consent = { privacy_consent: true, privacy_notice_version: "2027-01-01" };

export function signInAsAdmin() {
  cy.visit(`${web}/login`);
  cy.get("#email").type(adminEmail!);
  cy.get("#password").type(adminPassword!, { log: false });
  cy.get("form").submit();
  cy.location("pathname").should("eq", "/staff/compliance");
}

export function openFormAsAdmin() {
  signInAsAdmin();
  cy.visit(`${web}/staff/walk-ins`);
  cy.get("#doctor option").should("have.length.greaterThan", 1);
}

/** Fills every required field except the ID number, choosing the first doctor, room and service. */
export function fillRequiredFields(fullName: string) {
  cy.get("#full-name").clear().type(fullName);
  cy.get("#auto-rn").check();
  cy.get("#gender").clear().type("Female");
  cy.get("#date-of-birth").type("1995-04-10");
  cy.get("#home-address").clear().type("10 Jalan Mawar");
  cy.get("#home-state").clear().type("Selangor");
  cy.get("#home-office-phone").type("0387654321");
  cy.get("#mobile-phone").type("0112345678");
  cy.get("#next-of-kin-name").type("Siti Abdullah");
  cy.get("#next-of-kin-contact").type("0198765432");
  cy.get("#privacy-consent").check();
  for (const field of ["#doctor", "#room", "#appointment-type"]) {
    cy.get(`${field} option`).eq(1).then((option) => cy.get(field).select(String(option.val())));
  }
}

export function uniqueIc(): string {
  return String(Date.now()).slice(-12);
}
