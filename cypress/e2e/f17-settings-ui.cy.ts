// The API is mocked here; f17-settings-e2e.cy.ts covers the real one.
const web = "http://localhost:3000";

type Row = Record<string, string>;

const resources = [
  {
    kind: "doctor",
    path: "doctors",
    idField: "doctor_id",
    nameField: "full_name",
    first: "Dr Aminah",
    added: "Dr Lim",
    renamed: "Dr Aminah Yusof",
    lastWarning: "Walk-in registration and online booking stop",
  },
  {
    kind: "room",
    path: "rooms",
    idField: "room_id",
    nameField: "name",
    first: "Room 1",
    added: "Room 2",
    renamed: "Room 1A",
    lastWarning: "Walk-in registration stops",
  },
] as const;

type Resource = (typeof resources)[number];
const [doctors, rooms] = resources;

function row(resource: Resource, name: string, index = 1): Row {
  return { [resource.idField]: `20000000-0000-4000-8000-00000000000${index}`, [resource.nameField]: name };
}

function stubSession(role = "admin") {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role } } });
}

/** Serves a list that the test can change, so a reload shows what the server would return. */
function stubList(resource: Resource, names: string[]) {
  const state = { rows: names.map((name, index) => row(resource, name, index + 1)) };
  cy.intercept("GET", `/api/${resource.path}`, (request) => {
    request.reply({ body: { [resource.path]: state.rows } });
  }).as(`list-${resource.kind}`);
  return state;
}

function visitSettings(doctorNames: string[] = [doctors.first], roomNames: string[] = [rooms.first]) {
  stubSession();
  const state = { doctor: stubList(doctors, doctorNames), room: stubList(rooms, roomNames) };
  cy.visit(`${web}/staff/settings`);
  cy.contains("h1", "Doctors & rooms").should("be.visible");
  return state;
}

const addButton = (resource: Resource) => cy.contains("button", `+ Add ${resource.kind}`);
const dialogButton = (label: string) => cy.contains("dialog button", label);
const nameInput = (resource: Resource) => cy.get(`#${resource.kind}-name`);

describe("F-17 Settings: doctors and rooms", () => {
  it("shows both lists and marks the current navigation items", () => {
    visitSettings();
    cy.contains("li", doctors.first).should("be.visible");
    cy.contains("li", rooms.first).should("be.visible");
    cy.contains('nav[aria-label="Staff navigation"]:visible a', "Settings").should("have.attr", "aria-current", "page");
    cy.contains('nav[aria-label="Settings sections"] a', "Doctors & rooms").should("have.attr", "aria-current", "page");
  });

  for (const resource of resources) {
    it(`adds, renames and deletes a ${resource.kind}`, () => {
      const state = visitSettings()[resource.kind];

      cy.intercept("POST", `/api/${resource.path}`, (request) => {
        state.rows.push(row(resource, resource.added, 2));
        request.reply({ statusCode: 201, body: {} });
      }).as("add");
      addButton(resource).click();
      nameInput(resource).type(`  ${resource.added}  `);
      dialogButton("Save").click();
      cy.wait("@add").its("request.body").should("deep.equal", { [resource.nameField]: resource.added });
      cy.get("dialog").should("not.exist");
      cy.contains('[role="status"]', `${resource.added} added`).should("be.visible");
      cy.contains("li", resource.added).should("be.visible");
      addButton(resource).should("have.focus");

      cy.intercept("PATCH", `/api/${resource.path}/*`, (request) => {
        state.rows[0] = row(resource, resource.renamed);
        request.reply({ statusCode: 200, body: {} });
      }).as("rename");
      cy.get(`button[aria-label="Rename ${resource.first}"]`).click();
      nameInput(resource).should("have.value", resource.first).clear().type(resource.renamed);
      dialogButton("Save").click();
      cy.wait("@rename").its("request.body").should("deep.equal", { [resource.nameField]: resource.renamed });
      cy.contains('[role="status"]', `${resource.first} renamed to ${resource.renamed}`).should("be.visible");
      cy.get(`button[aria-label="Rename ${resource.renamed}"]`).should("have.focus");

      cy.intercept("DELETE", `/api/${resource.path}/*`, (request) => {
        state.rows = state.rows.slice(1);
        request.reply({ statusCode: 204 });
      }).as("delete");
      cy.get(`button[aria-label="Delete ${resource.renamed}"]`).click();
      cy.get("dialog").should("contain", `Delete ${resource.renamed}?`).and("not.contain", resource.lastWarning);
      dialogButton("Delete").click();
      cy.wait("@delete");
      cy.get("dialog").should("not.exist");
      cy.contains('[role="status"]', `${resource.renamed} deleted`).should("be.visible");
      cy.contains("li", resource.renamed).should("not.exist");
      cy.get(`#${resource.kind}-heading`).should("have.focus");
    });

    it(`warns before deleting the last ${resource.kind}`, () => {
      visitSettings();
      cy.get(`button[aria-label="Delete ${resource.first}"]`).click();
      cy.get("dialog").should("contain", resource.lastWarning);
    });
  }

  it("shows loading, then explains an empty list", () => {
    stubSession();
    cy.intercept("GET", "/api/doctors", { delay: 800, body: { doctors: [] } });
    stubList(rooms, []);
    cy.visit(`${web}/staff/settings`);
    cy.contains('[role="status"]', "Loading doctors").should("be.visible");
    cy.contains("No doctors yet. Walk-in registration needs at least one doctor and one room.").should("be.visible");
    cy.contains("No rooms yet.").should("be.visible");
    addButton(doctors).should("be.visible");
  });

  it("retries a list that failed to load while the other card keeps working", () => {
    let failing = true;
    stubSession();
    cy.intercept("GET", "/api/doctors", (request) => {
      if (failing) request.reply({ statusCode: 500, body: { error: "Unable to list doctor" } });
      else request.reply({ body: { doctors: [row(doctors, doctors.first)] } });
    });
    stubList(rooms, [rooms.first]);
    cy.visit(`${web}/staff/settings`);
    cy.contains('[role="alert"]', "Unable to list doctor").should("be.visible");
    addButton(rooms).click();
    nameInput(rooms).should("be.visible");
    dialogButton("Cancel").click();
    cy.then(() => { failing = false; });
    cy.contains("button", "Try again").click();
    cy.contains("li", doctors.first).should("be.visible");
  });

  it("checks the name before calling the API", () => {
    visitSettings();
    cy.intercept("POST", "/api/doctors", cy.spy().as("add"));
    addButton(doctors).click();
    nameInput(doctors).type("   ");
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Enter a name.").should("be.visible");
    nameInput(doctors).clear().type("a".repeat(101), { delay: 0 });
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Use 100 characters or fewer.").should("be.visible");
    cy.get("@add").should("not.have.been.called");
  });

  it("keeps what was typed when the name is a duplicate", () => {
    visitSettings();
    cy.intercept("POST", "/api/doctors", {
      statusCode: 409,
      body: { error: "A doctor with this name already exists" },
    });
    addButton(doctors).click();
    nameInput(doctors).type("dr aminah");
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "A doctor with this name already exists").should("be.visible");
    nameInput(doctors).should("have.value", "dr aminah").and("have.focus");
  });

  it("disables the buttons while saving", () => {
    visitSettings();
    let calls = 0;
    cy.intercept("POST", "/api/doctors", (request) => {
      calls += 1;
      request.reply({ delay: 800, statusCode: 201, body: {} });
    });
    addButton(doctors).click();
    nameInput(doctors).type("Dr Lim");
    dialogButton("Save").dblclick();
    dialogButton("Saving…").should("be.disabled");
    dialogButton("Cancel").should("be.disabled");
    cy.get("dialog").should("not.exist");
    cy.then(() => expect(calls).to.equal(1));
  });

  for (const [blocking, message] of [
    [{ active_tickets: 2, upcoming_appointments: 1 }, "Dr Aminah has 2 patients in today's queue and 1 upcoming appointment."],
    [{ active_tickets: 1, upcoming_appointments: 0 }, "Dr Aminah has 1 patient in today's queue."],
    [{ active_tickets: 0, upcoming_appointments: 3 }, "Dr Aminah has 3 upcoming appointments."],
  ] as const) {
    it(`explains a blocked delete: ${message}`, () => {
      visitSettings();
      cy.intercept("DELETE", "/api/doctors/*", {
        statusCode: 409,
        body: { error: "Dr Aminah cannot be deleted while it has active work", blocking },
      });
      cy.get(`button[aria-label="Delete ${doctors.first}"]`).click();
      dialogButton("Delete").click();
      cy.contains('dialog [role="alert"]', message).should("be.visible");
      dialogButton("Delete").should("not.exist");
      dialogButton("Close").click();
      cy.contains("li", doctors.first).should("be.visible");
    });
  }

  for (const action of ["Rename", "Delete"] as const) {
    it(`reloads the list when ${action.toLowerCase()} finds the item already deleted`, () => {
      const state = visitSettings().room;
      cy.intercept(action === "Rename" ? "PATCH" : "DELETE", "/api/rooms/*", (request) => {
        state.rows = [];
        request.reply({ statusCode: 404, body: { error: "Room not found" } });
      });
      cy.get(`button[aria-label="${action} ${rooms.first}"]`).click();
      dialogButton(action === "Rename" ? "Save" : "Delete").click();
      cy.get("dialog").should("not.exist");
      cy.contains('[role="status"]', `${rooms.first} no longer exists.`).should("be.visible");
      cy.contains("li", rooms.first).should("not.exist");
    });
  }

  it("goes to sign-in when the session expires", () => {
    visitSettings();
    cy.intercept("POST", "/api/rooms", { statusCode: 401, body: { error: "Authentication required" } });
    addButton(rooms).click();
    nameInput(rooms).type("Room 9");
    dialogButton("Save").click();
    cy.location("pathname").should("eq", "/login");
  });

  it("goes to sign-in when there is no session", () => {
    cy.intercept("GET", "/api/auth/me", { statusCode: 401, body: { error: "Authentication required" } });
    cy.visit(`${web}/staff/settings`);
    cy.location("pathname").should("eq", "/login");
  });

  it("redirects a patient away without loading the lists", () => {
    stubSession("patient");
    cy.intercept("GET", "/api/appointments*", { body: { appointments: [] } });
    cy.intercept("GET", "/api/doctors", cy.spy().as("list"));
    cy.intercept("GET", "/api/rooms", cy.spy().as("roomList"));
    cy.visit(`${web}/staff/settings`);
    cy.location("pathname").should("eq", "/patient/dashboard");
    cy.get("@list").should("not.have.been.called");
    cy.get("@roomList").should("not.have.been.called");
  });

  it("closes a dialog on Escape and returns focus to its button", () => {
    visitSettings();
    for (const label of [`Rename ${doctors.first}`, `Delete ${rooms.first}`]) {
      cy.get(`button[aria-label="${label}"]`).focus().click();
      cy.get("dialog[open]").should("exist");
      // Cypress cannot send a native Escape; this is the event the browser raises for it.
      cy.get("dialog").trigger("cancel");
      cy.get("dialog").should("not.exist");
      cy.get(`button[aria-label="${label}"]`).should("have.focus");
    }
  });

  it("fits a 390px screen with long names", () => {
    cy.viewport(390, 844);
    visitSettings(["D".repeat(100)], ["R".repeat(100)]);
    const fits = () => cy.document().should((document) => {
      expect(document.documentElement.scrollWidth).to.be.at.most(390);
    });
    cy.contains("li", "D".repeat(100)).should("be.visible");
    for (const label of ["Walk-ins", "Account review", "Settings"]) {
      cy.contains('nav[aria-label="Staff navigation"]:visible a', label).should("be.visible");
    }
    cy.get('nav[aria-label="Staff navigation"]:visible').should(($nav) => {
      expect($nav[0].scrollWidth).to.be.at.most($nav[0].clientWidth);
    });
    fits();
    cy.get(`button[aria-label="Delete ${"D".repeat(100)}"]`).click();
    cy.get("dialog").should("be.visible");
    fits();
  });

  it("signs out through the API", () => {
    visitSettings();
    cy.intercept("POST", "/api/auth/logout", { statusCode: 204 }).as("logout");
    cy.contains("button:visible", "Sign out").click();
    cy.wait("@logout");
    cy.location("pathname").should("eq", "/login");
  });

  it("stays on the page when sign-out fails", () => {
    visitSettings();
    cy.intercept("POST", "/api/auth/logout", { statusCode: 500, body: { error: "Unavailable" } });
    cy.contains("button:visible", "Sign out").click();
    cy.contains('[role="alert"]', "Unable to sign out.").should("be.visible");
    cy.location("pathname").should("eq", "/staff/settings");
  });
});
