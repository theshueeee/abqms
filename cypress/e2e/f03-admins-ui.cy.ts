// The API is mocked here; f03-admins-e2e.cy.ts covers the real one.
const web = "http://localhost:3000";
const myId = "10000000-0000-4000-8000-000000000001";

function admin(index: number, name: string, isActive = true) {
  return {
    staff_id: `10000000-0000-4000-8000-00000000000${index}`,
    full_name: name,
    email: `admin${index}@example.com`,
    phone_number: "0123456789",
    is_active: isActive,
    created_at: "2030-01-01T00:00:00.000Z",
    added_by: null,
  };
}

/** Serves a list that the test can change, so a reload shows what the server would return. */
function visitAdmins() {
  const state = { rows: [admin(1, "Aminah"), admin(2, "Badrul"), admin(3, "Chong", false)] };
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: myId, role: "admin" } } });
  cy.intercept("GET", "/api/auth/staff", (request) => request.reply({ body: { staff: state.rows } })).as("list");
  cy.visit(`${web}/staff/settings/admins`);
  cy.contains("h1", "Admin accounts").should("be.visible");
  return state;
}

const row = (name: string) => cy.contains("li", name);
const dialogButton = (label: string) => cy.contains("dialog button", label);

function fillNewAdmin(password = "a-long-first-password") {
  cy.contains("button", "+ Add admin").click();
  cy.get("#admin-full_name").type("  Devi  ");
  cy.get("#admin-email").type("devi@example.com");
  cy.get("#admin-phone_number").type("0112223333");
  cy.get("#admin-password").type(password);
}

describe("F-03 Settings: admin accounts", () => {
  it("lists admins, marks you and your own button is disabled", () => {
    visitAdmins();
    cy.contains('nav[aria-label="Settings sections"] a', "Admin accounts").should("have.attr", "aria-current", "page");
    row("Aminah").should("contain", "You").and("contain", "Active").and("contain", "admin1@example.com");
    cy.get('button[aria-label="Deactivate Aminah"]').should("be.disabled");
    cy.get('button[aria-label="Deactivate Badrul"]').should("be.enabled");
    row("Chong").should("contain", "Inactive").and("not.contain", "You");
  });

  it("shows loading, then a load error that can be retried", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: myId, role: "admin" } } });
    cy.intercept("GET", "/api/auth/staff", { statusCode: 500, delay: 500, body: { error: "Server trouble" } });
    cy.visit(`${web}/staff/settings/admins`);
    cy.contains("Loading admin accounts").should("be.visible");
    cy.contains('[role="alert"]', "Server trouble").should("be.visible");
    cy.intercept("GET", "/api/auth/staff", { body: { staff: [admin(1, "Aminah")] } });
    cy.contains("button", "Try again").click();
    row("Aminah").should("be.visible");
  });

  it("checks the new admin's fields before sending", () => {
    visitAdmins();
    cy.intercept("POST", "/api/auth/staff/create", cy.spy().as("create"));
    fillNewAdmin("too-short");
    dialogButton("Add admin").click();
    cy.contains('dialog [role="alert"]', "at least 12 characters").should("be.visible");
    cy.get("@create").should("not.have.been.called");
  });

  it("adds an admin once, and forgets the password", () => {
    const state = visitAdmins();
    cy.intercept("POST", "/api/auth/staff/create", (request) => {
      state.rows.push(admin(4, "Devi"));
      request.reply({ statusCode: 201, delay: 300, body: {} });
    }).as("create");
    fillNewAdmin();
    dialogButton("Add admin").dblclick();
    cy.wait("@create").its("request.body").should("deep.equal", {
      full_name: "Devi",
      email: "devi@example.com",
      phone_number: "0112223333",
      password: "a-long-first-password",
      role: "admin",
    });
    cy.get("dialog").should("not.exist");
    cy.contains('[role="status"]', "Devi added").should("be.visible");
    row("Devi").should("be.visible");
    cy.get("@create.all").should("have.length", 1);
    cy.contains("a-long-first-password").should("not.exist");
    cy.contains("button", "+ Add admin").should("have.focus").click();
    cy.get("#admin-password").should("have.value", "");
  });

  it("keeps the dialog open when the email is taken", () => {
    visitAdmins();
    cy.intercept("POST", "/api/auth/staff/create", { statusCode: 409, body: { error: "Email is already registered" } });
    fillNewAdmin();
    dialogButton("Add admin").click();
    cy.contains('dialog [role="alert"]', "Email is already registered").should("be.visible");
    cy.get("#admin-email").should("have.value", "devi@example.com");
    cy.get("dialog").trigger("cancel");
    cy.get("dialog").should("not.exist");
  });

  it("asks before deactivating, then reactivates", () => {
    const state = visitAdmins();
    cy.intercept("PATCH", "/api/auth/staff/*", (request) => {
      state.rows[1] = admin(2, "Badrul", request.body.is_active);
      request.reply({ body: {} });
    }).as("change");

    cy.get('button[aria-label="Deactivate Badrul"]').click();
    cy.contains("dialog", "signed out immediately").should("be.visible");
    dialogButton("Cancel").click();
    cy.get("@change.all").should("have.length", 0);

    cy.get('button[aria-label="Deactivate Badrul"]').click();
    dialogButton("Deactivate").click();
    cy.wait("@change").its("request.body").should("deep.equal", { is_active: false });
    cy.contains('[role="status"]', "Badrul deactivated").should("be.visible");
    row("Badrul").should("contain", "Inactive");

    cy.get('button[aria-label="Reactivate Badrul"]').click();
    cy.wait("@change").its("request.body").should("deep.equal", { is_active: true });
    cy.contains('[role="status"]', "Badrul reactivated").should("be.visible");
  });

  it("shows why a change was refused", () => {
    visitAdmins();
    cy.intercept("PATCH", "/api/auth/staff/*", { statusCode: 409, body: { error: "At least one admin must stay active" } });
    cy.get('button[aria-label="Deactivate Badrul"]').click();
    dialogButton("Deactivate").click();
    cy.contains('dialog [role="alert"]', "At least one admin must stay active").should("be.visible");
    dialogButton("Cancel").click();
    cy.get('button[aria-label="Reactivate Chong"]').click();
    cy.contains('[role="alert"]', "At least one admin must stay active").should("be.visible");
  });

  it("returns to sign-in when the session has ended", () => {
    visitAdmins();
    cy.intercept("PATCH", "/api/auth/staff/*", { statusCode: 401, body: { error: "Authentication required" } });
    cy.get('button[aria-label="Reactivate Chong"]').click();
    cy.location("pathname").should("eq", "/login");
  });

  it("sends a patient away", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "9", role: "patient" } } });
    cy.visit(`${web}/staff/settings/admins`);
    cy.location("pathname").should("eq", "/patient/dashboard");
  });
});
