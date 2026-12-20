// The API is mocked here; f04-services-e2e.cy.ts covers the real one.
const web = "http://localhost:3000";
const page = `${web}/staff/settings/services`;

type Service = {
  appointment_type_id: string;
  appointment_type: string;
  default_duration_minutes: number;
  is_active: boolean;
};

function service(name: string, minutes = 30, active = true, index = 1): Service {
  return {
    appointment_type_id: `10000000-0000-4000-8000-00000000000${index}`,
    appointment_type: name,
    default_duration_minutes: minutes,
    is_active: active,
  };
}

const checkup = service("General Checkup");
const whitening = service("Whitening", 60, false, 2);

function stubSession(role = "admin") {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role } } });
}

/** Serves a list that the test can change, so a reload shows what the server would return. */
function visitServices(rows: Service[] = [checkup, whitening]) {
  const state = { rows };
  stubSession();
  cy.intercept("GET", "/api/appointment-types/all", (request) => {
    request.reply({ body: { appointment_types: state.rows } });
  });
  cy.visit(page);
  cy.contains("h1", "Services").should("be.visible");
  return state;
}

const addButton = () => cy.contains("button", "+ Add service");
const dialogButton = (label: string) => cy.contains("dialog button", label);
const button = (label: string) => cy.get(`button[aria-label="${label}"]`);

describe("F-04 Settings: services", () => {
  it("lists every service and marks the current section", () => {
    visitServices();
    cy.contains("tr", "General Checkup").should("contain", "30 min").and("contain", "Active");
    cy.contains("tr", "Whitening").should("contain", "60 min").and("contain", "Inactive");
    cy.contains('nav[aria-label="Settings sections"] a', "Services").should("have.attr", "aria-current", "page");
    button("Deactivate General Checkup").should("be.visible");
    button("Activate Whitening").should("be.visible");
  });

  it("adds a service", () => {
    const state = visitServices();
    cy.intercept("POST", "/api/appointment-types", (request) => {
      state.rows = [...state.rows, service("Scaling", 90, true, 3)];
      request.reply({ statusCode: 201, body: {} });
    }).as("add");
    addButton().click();
    cy.get("#service-name").type("  Scaling  ");
    cy.get("#service-duration option").should("have.length", 10).last().should("have.value", "300");
    cy.get("#service-duration").select("90");
    dialogButton("Save").click();
    cy.wait("@add").its("request.body").should("deep.equal", {
      appointment_type: "Scaling",
      default_duration_minutes: 90,
    });
    cy.get("dialog").should("not.exist");
    cy.contains('[role="status"]', "Scaling added").should("be.visible");
    cy.contains("tr", "Scaling").should("contain", "90 min");
    addButton().should("have.focus");
  });

  it("sends only what was changed", () => {
    const state = visitServices();
    cy.intercept("PATCH", "/api/appointment-types/*", (request) => {
      state.rows = [{ ...checkup, appointment_type: "Check-up" }, whitening];
      request.reply({ body: {} });
    }).as("edit");
    button("Edit General Checkup").click();
    cy.get("#service-duration").should("have.value", "30");
    cy.get("#service-name").should("have.value", "General Checkup").clear().type("Check-up");
    dialogButton("Save").click();
    cy.wait("@edit").its("request.body").should("deep.equal", { appointment_type: "Check-up" });
    cy.contains('[role="status"]', "Check-up saved").should("be.visible");
    button("Edit Check-up").should("have.focus");
  });

  it("closes without a request when nothing changed", () => {
    visitServices();
    cy.intercept("PATCH", "/api/appointment-types/*", cy.spy().as("edit"));
    button("Edit General Checkup").click();
    dialogButton("Save").click();
    cy.get("dialog").should("not.exist");
    cy.get("@edit").should("not.have.been.called");
  });

  it("keeps a stored duration that is not on the list", () => {
    visitServices([service("Old service", 45)]);
    button("Edit Old service").click();
    cy.get("#service-duration").should("have.value", "45");
  });

  for (const [name, label, active, word] of [
    ["General Checkup", "Deactivate", false, "deactivated"],
    ["Whitening", "Activate", true, "activated"],
  ] as const) {
    it(`asks before it ${label.toLowerCase()}s a service`, () => {
      const state = visitServices();
      cy.intercept("PATCH", "/api/appointment-types/*", (request) => {
        state.rows = state.rows.map((row) => (row.appointment_type === name ? { ...row, is_active: active } : row));
        request.reply({ body: {} });
      }).as("toggle");
      button(`${label} ${name}`).click();
      cy.get("dialog").should("contain", `${label} ${name}?`);
      dialogButton(label).click();
      cy.wait("@toggle").its("request.body").should("deep.equal", { is_active: active });
      cy.contains('[role="status"]', `${name} ${word}`).should("be.visible");
      button(`${active ? "Deactivate" : "Activate"} ${name}`).should("have.focus");
    });
  }

  it("explains why the last active service cannot be deactivated", () => {
    visitServices();
    const error = "The last active service cannot be deactivated, or booking would stop";
    cy.intercept("PATCH", "/api/appointment-types/*", { statusCode: 409, body: { error } });
    button("Deactivate General Checkup").click();
    dialogButton("Deactivate").click();
    cy.contains('dialog [role="alert"]', error).should("be.visible");
    dialogButton("Cancel").click();
    cy.contains("tr", "General Checkup").should("contain", "Active");
  });

  it("explains a refused duration change", () => {
    visitServices();
    cy.intercept("PATCH", "/api/appointment-types/*", {
      statusCode: 409,
      body: { error: "In use", blocking: { active_tickets: 1, upcoming_appointments: 2 } },
    });
    button("Edit General Checkup").click();
    cy.get("#service-duration").select("60");
    dialogButton("Save").click();
    cy.contains(
      'dialog [role="alert"]',
      "General Checkup has 1 patient in today's queue and 2 upcoming appointments, so its duration cannot change. Add a new service instead.",
    ).should("be.visible");
    cy.get("#service-duration").should("have.value", "60");
  });

  it("checks the name before calling the API", () => {
    visitServices();
    cy.intercept("POST", "/api/appointment-types", cy.spy().as("add"));
    addButton().click();
    cy.get("#service-name").type("   ");
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Enter a name.").should("be.visible");
    cy.get("#service-name").clear().type("a".repeat(101), { delay: 0 });
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Use 100 characters or fewer.").should("be.visible");
    cy.get("@add").should("not.have.been.called");
  });

  it("keeps what was typed when the name is a duplicate", () => {
    visitServices();
    cy.intercept("POST", "/api/appointment-types", {
      statusCode: 409,
      body: { error: "A service with this name already exists" },
    });
    addButton().click();
    cy.get("#service-name").type("whitening");
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "A service with this name already exists").should("be.visible");
    cy.get("#service-name").should("have.value", "whitening").and("have.focus");
  });

  it("disables the buttons while saving", () => {
    visitServices();
    let calls = 0;
    cy.intercept("POST", "/api/appointment-types", (request) => {
      calls += 1;
      request.reply({ delay: 800, statusCode: 201, body: {} });
    });
    addButton().click();
    cy.get("#service-name").type("Scaling");
    dialogButton("Save").dblclick();
    dialogButton("Saving…").should("be.disabled");
    dialogButton("Cancel").should("be.disabled");
    cy.get("dialog").should("not.exist");
    cy.then(() => expect(calls).to.equal(1));
  });

  it("shows loading, then explains an empty list", () => {
    stubSession();
    cy.intercept("GET", "/api/appointment-types/all", { delay: 800, body: { appointment_types: [] } });
    cy.visit(page);
    cy.contains('[role="status"]', "Loading services").should("be.visible");
    cy.contains("No services yet.").should("be.visible");
    addButton().should("be.visible");
  });

  it("retries a list that failed to load", () => {
    let failing = true;
    stubSession();
    cy.intercept("GET", "/api/appointment-types/all", (request) => {
      if (failing) request.reply({ statusCode: 500, body: { error: "Unable to list services" } });
      else request.reply({ body: { appointment_types: [checkup] } });
    });
    cy.visit(page);
    cy.contains('[role="alert"]', "Unable to list services").should("be.visible");
    cy.then(() => { failing = false; });
    cy.contains("button", "Try again").click();
    cy.contains("tr", "General Checkup").should("be.visible");
  });

  it("reloads the list when a service no longer exists", () => {
    const state = visitServices();
    cy.intercept("PATCH", "/api/appointment-types/*", (request) => {
      state.rows = [checkup];
      request.reply({ statusCode: 404, body: { error: "Service not found" } });
    });
    button("Activate Whitening").click();
    dialogButton("Activate").click();
    cy.get("dialog").should("not.exist");
    cy.contains('[role="status"]', "Whitening no longer exists.").should("be.visible");
    cy.contains("tr", "Whitening").should("not.exist");
  });

  it("goes to sign-in when the session expires", () => {
    visitServices();
    cy.intercept("POST", "/api/appointment-types", { statusCode: 401, body: { error: "Authentication required" } });
    addButton().click();
    cy.get("#service-name").type("Scaling");
    dialogButton("Save").click();
    cy.location("pathname").should("eq", "/login");
  });

  it("redirects a patient away without loading the services", () => {
    stubSession("patient");
    cy.intercept("GET", "/api/appointments*", { body: { appointments: [] } });
    cy.intercept("GET", "/api/appointment-types/all", cy.spy().as("list"));
    cy.visit(page);
    cy.location("pathname").should("eq", "/patient/dashboard");
    cy.get("@list").should("not.have.been.called");
  });

  it("closes a dialog on Escape and returns focus to its button", () => {
    visitServices();
    for (const label of ["Edit General Checkup", "Deactivate General Checkup"]) {
      button(label).focus().click();
      cy.get("dialog[open]").should("exist");
      // Cypress cannot send a native Escape; this is the event the browser raises for it.
      cy.get("dialog").trigger("cancel");
      cy.get("dialog").should("not.exist");
      button(label).should("have.focus");
    }
  });

  it("stacks the services as cards on a 390px screen", () => {
    cy.viewport(390, 844);
    const long = "S".repeat(100);
    visitServices([service(long)]);
    const fits = () => cy.document().should((document) => {
      expect(document.documentElement.scrollWidth).to.be.at.most(390);
    });
    cy.contains("th", "Duration").should("not.be.visible");
    cy.contains("tr", long).should("have.css", "display", "block");
    button(`Edit ${long}`).should("be.visible");
    fits();
    button(`Deactivate ${long}`).click();
    cy.get("dialog").should("be.visible");
    fits();
  });
});
