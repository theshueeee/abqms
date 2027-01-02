// F-20 part 1: concern levels, the Suggested tab and Suspend. The API is mocked here.
export {};

const web = "http://localhost:3000";
const id = "50000000-0000-4000-8000-000000000011";

const signals = { late_cancellations: 1, no_shows: 3, reschedules: 2, strongest: "no_shows", window_days: 90 };
const patient = {
  patient_id: id, full_name: "Aiman Hakim", ic_number: "900101-10-1234", phone_number: "012-345 6789",
  email: "aiman@example.com", account_status: "active",
};
const row = { patient, review_status: "active", signals, concern: "high", last_action: null };
const timeline = {
  patient, review_status: "active", signals, concern: "high", suggested: true,
  events: [
    {
      type: "no_show", at: "2030-10-10T07:00:00.000Z", source: "No-show", title: "General Checkup - Dr. Sarah",
      details: { scheduled_datetime: "2030-10-10T07:00:00.000Z" },
    },
  ],
};

function mock(items: unknown[] = [row], suggested = items.length) {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "staff", role: "admin" } } });
  cy.intercept("GET", "/api/accounts/review*", {
    body: { items, counts: { suggested, suspended: 0 }, page: 1, page_size: 10, total: items.length },
  }).as("review");
  cy.intercept("GET", `/api/accounts/${id}/timeline`, { body: timeline }).as("timeline");
}

function openPatient() {
  mock();
  cy.visit(`${web}/staff/compliance?tab=suggested`);
  cy.wait("@review").its("request.url").should("include", "status=suggested");
  cy.contains("tr", "Aiman Hakim").click();
  cy.wait("@timeline");
}

const panel = () => cy.get('[role="dialog"]');

describe("F-20 suggested account reviews", () => {
  it("lists suggested patients with their concern level", () => {
    mock();
    cy.visit(`${web}/staff/compliance`);
    cy.get('[role="tab"]').should("have.length", 2);
    cy.get('[role="tab"][aria-label="Suggested, 1"]').should("have.attr", "aria-selected", "true");
    cy.contains("tr", "Aiman Hakim").should("contain", "3 no-shows").and("contain", "High concern");
  });

  it("shows the counts, and only Suspend Account, with no notes", () => {
    openPatient();
    panel().within(() => {
      cy.contains("Status: Active");
      cy.contains("High concern");
      cy.contains("3 no-shows, 1 late cancellation, 2 reschedules in 90 days");
      cy.get("footer button").should("have.length", 1).and("contain", "Suspend Account");
      cy.get("textarea").should("not.exist");
    });
  });

  it("suspends after confirmation, and Cancel sends nothing", () => {
    openPatient();
    cy.intercept("PATCH", `/api/accounts/${id}/suspend`, { body: { action: "suspended" } }).as("suspend");
    cy.contains("button", "Suspend Account").click();
    cy.get('[role="alertdialog"]').contains("button", "Cancel").click();
    cy.get("@suspend.all").should("have.length", 0);
    cy.contains("button", "Suspend Account").click();
    cy.get('[role="alertdialog"]').should("contain", "They will not be able to sign in or book until unsuspended.").contains("button", "Confirm").click();
    cy.wait("@suspend").its("request.body").should("deep.equal", { expected_status: "active" });
    cy.contains('[role="status"]', "Account suspended: Aiman Hakim");
  });

  it("shows a conflict and reloads", () => {
    openPatient();
    cy.intercept("PATCH", `/api/accounts/${id}/suspend`, { statusCode: 409, body: { error: "Account is not suggested for review" } });
    cy.contains("button", "Suspend Account").click();
    cy.get('[role="alertdialog"]').contains("button", "Confirm").click();
    cy.contains('[role="alert"]', "Account is not suggested for review");
    cy.wait("@review");
    cy.wait("@timeline");
  });

  it("shows the empty state", () => {
    mock([]);
    cy.visit(`${web}/staff/compliance?tab=suggested`);
    cy.contains("No suggested accounts right now.");
  });

  it("fits a 390px screen", () => {
    cy.viewport(390, 844);
    mock();
    cy.visit(`${web}/staff/compliance?tab=suggested`);
    cy.contains("ul li button", "Aiman Hakim").should("contain", "High concern").click();
    cy.wait("@timeline");
    cy.contains("button", "Suspend Account").click();
    cy.get('[role="alertdialog"]').should("be.visible");
    cy.window().then((win) => {
      expect(win.document.documentElement.scrollWidth).to.be.at.most(win.innerWidth);
    });
  });
});
