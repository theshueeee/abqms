import {
  adminEmail,
  adminPassword,
  fillRequiredFields,
  signInAsAdmin,
  uniqueIc,
  web,
} from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
type Ticket = { doctor_id: string; room_id: string; queue_status: string };

function add(kind: "doctor" | "room", name: string) {
  cy.contains("button", `+ Add ${kind}`).click();
  cy.get(`#${kind}-name`).type(name);
  cy.contains("dialog button", "Save").click();
  cy.contains('[role="status"]', `${name} added`).should("be.visible");
  cy.get("dialog").should("not.exist");
}

/** Selects the option with this label and yields its value. */
function choose(field: string, label: string) {
  cy.contains(`${field} option`, label).then((option) => {
    cy.get(field).select(String(option.val()));
  });
  return cy.get(field).invoke("val");
}

(adminEmail && adminPassword ? describe : describe.skip)("F-17 Settings, end to end", () => {
  it("manages the doctors and rooms that walk-in registration offers", () => {
    const stamp = Date.now();
    const doctor = `Dr E2E ${stamp}`;
    const unused = `Dr Unused ${stamp}`;
    const room = `Room E2E ${stamp}`;
    const renamedRoom = `${room} renamed`;

    signInAsAdmin();
    cy.visit(`${web}/staff/settings`);
    add("doctor", doctor);
    add("room", room);

    cy.get(`button[aria-label="Rename ${room}"]`).click();
    cy.get("#room-name").clear().type(renamedRoom);
    cy.contains("dialog button", "Save").click();
    cy.contains('[role="status"]', `renamed to ${renamedRoom}`).should("be.visible");

    cy.visit(`${web}/staff/walk-ins`);
    fillRequiredFields("Settings E2E Patient");
    cy.get("#id-number").type(uniqueIc());
    choose("#doctor", doctor).then((doctorId) => {
      choose("#room", renamedRoom).then((roomId) => {
        cy.intercept("POST", "/api/walkin/register").as("register");
        cy.contains("button", "Save & Add to Queue").click();
        cy.wait("@register").then(({ response }) => {
          expect(response!.statusCode).to.equal(201);
          cy.task<Ticket>("findQueueTicket", response!.body.queue_ticket.ticket_id).should("deep.include", {
            doctor_id: doctorId,
            room_id: roomId,
            queue_status: "waiting",
          });
        });
      });
    });

    cy.visit(`${web}/staff/settings`);
    cy.get(`button[aria-label="Delete ${doctor}"]`).click();
    cy.contains("dialog button", "Delete").click();
    cy.contains('dialog [role="alert"]', `${doctor} has 1 patient in today's queue.`).should("be.visible");
    cy.contains("dialog button", "Close").click();
    cy.contains("li", doctor).should("be.visible");

    add("doctor", unused);
    cy.visit(`${web}/staff/walk-ins`);
    cy.contains("#doctor option", unused).should("exist");
    cy.visit(`${web}/staff/settings`);
    cy.get(`button[aria-label="Delete ${unused}"]`).click();
    cy.contains("dialog button", "Delete").click();
    cy.contains('[role="status"]', `${unused} deleted`).should("be.visible");
    cy.visit(`${web}/staff/walk-ins`);
    cy.contains("#doctor option", doctor).should("exist");
    cy.contains("#doctor option", unused).should("not.exist");
  });
});
