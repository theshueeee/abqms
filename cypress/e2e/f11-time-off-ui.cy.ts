// The API is mocked here; f11-time-off-e2e.cy.ts covers the real one.
const web = "http://localhost:3000";

// 11:00 on 10 February 2030 in clinic time.
const now = Date.UTC(2030, 1, 10, 3);

const lim = { doctor_id: "20000000-0000-4000-8000-000000000001", full_name: "Dr Lim" };
const aminah = { doctor_id: "20000000-0000-4000-8000-000000000002", full_name: "Dr Aminah" };

type Block = {
  block_id: string;
  doctor_id: string;
  start_datetime: string;
  end_datetime: string;
  block_reason: string;
  notes: string | null;
};

function block(id: number, doctorId: string, start: string, end: string, reason: string): Block {
  return {
    block_id: `40000000-0000-4000-8000-00000000000${id}`,
    doctor_id: doctorId,
    start_datetime: start,
    end_datetime: end,
    block_reason: reason,
    notes: null,
  };
}

const ended = block(1, lim.doctor_id, "2030-02-09T01:00:00.000Z", "2030-02-09T02:00:00.000Z", "Ended course");
const current = block(2, lim.doctor_id, "2030-02-10T01:00:00.000Z", "2030-02-10T05:00:00.000Z", "Academic duty");
const upcoming = block(3, aminah.doctor_id, "2030-12-21T16:00:00.000Z", "2030-12-24T16:00:00.000Z", "Annual leave");

function stubPage(blocks: Block[] = []) {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role: "admin" } } });
  cy.intercept("GET", "/api/doctors", { body: { doctors: [lim, aminah] } });
  const state = { blocks };
  cy.intercept("GET", "/api/timeblocks", (request) => request.reply({ body: { timeblocks: state.blocks } })).as("list");
  return state;
}

function visitPage(blocks: Block[] = []) {
  const state = stubPage(blocks);
  cy.clock(now, ["Date"]);
  cy.visit(`${web}/staff/settings/time-off`);
  cy.contains("h1", "Doctor time off").should("be.visible");
  return state;
}

const addButton = () => cy.contains("button", "+ Add time off");
const dialogButton = (label: string) => cy.contains("dialog button", label);

function fillForm(start = "2030-12-22", end = "2030-12-24") {
  addButton().click();
  cy.get("#time-off-doctor").select(lim.doctor_id);
  cy.get("#time-off-start-date").type(start);
  cy.get("#time-off-end-date").type(end);
  cy.get("#time-off-reason").type("Annual leave");
}

describe("F-11 Settings: doctor time off", () => {
  it("lists current and upcoming time off and marks the current menu item", () => {
    visitPage([ended, current, upcoming]);
    cy.contains('nav[aria-label="Settings sections"] a', "Doctor time off").should("have.attr", "aria-current", "page");
    cy.get("section li").should("have.length", 2);
    cy.get("section li").eq(0).should("contain", "Dr Lim").and("contain", "10 Feb 2030, 9:00 AM to 1:00 PM")
      .and("contain", "Academic duty");
    cy.get("section li").eq(1).should("contain", "Dr Aminah").and("contain", "22 Dec 2030 to 24 Dec 2030, all day");
    cy.contains("Ended course").should("not.exist");

    cy.get("#time-off-filter").select(aminah.doctor_id);
    cy.get("section li").should("have.length", 1).and("contain", "Dr Aminah");
  });

  it("shows loading, then explains an empty list", () => {
    stubPage();
    cy.intercept("GET", "/api/timeblocks", { delay: 1000, body: { timeblocks: [] } });
    cy.visit(`${web}/staff/settings/time-off`);
    cy.contains('[role="status"]', "Loading time off").should("be.visible");
    cy.contains("No current or upcoming time off.").should("be.visible");
  });

  it("offers a retry when loading fails", () => {
    stubPage();
    let fail = true;
    cy.intercept("GET", "/api/timeblocks", (request) => {
      request.reply(fail ? { statusCode: 500, body: { error: "Unable to list time blocks" } } : { body: { timeblocks: [current] } });
    });
    cy.visit(`${web}/staff/settings/time-off`);
    cy.contains('[role="alert"]', "Unable to list time blocks").should("be.visible").then(() => {
      fail = false;
    });
    cy.contains("button", "Try again").click();
    cy.contains("li", "Academic duty").should("be.visible");
  });

  it("sends all day time off up to the midnight after the end date", () => {
    const state = visitPage();
    cy.intercept("POST", "/api/timeblocks", (request) => {
      state.blocks = [upcoming];
      request.reply({ statusCode: 201, body: {} });
    }).as("add");
    fillForm();
    cy.get("#time-off-all-day").should("be.checked");
    cy.get("#time-off-start-time").should("not.exist");
    dialogButton("Save").click();
    cy.wait("@add").its("request.body").should("deep.equal", {
      doctor_id: lim.doctor_id,
      start_datetime: "2030-12-22T00:00:00+08:00",
      end_datetime: "2030-12-25T00:00:00+08:00",
      block_reason: "Annual leave",
    });
    cy.get("dialog").should("not.exist");
    cy.contains('[role="status"]', "Time off added for Dr Lim").should("be.visible");
    cy.contains("li", "Annual leave").should("be.visible");
    addButton().should("have.focus");
  });

  it("sends part day times in clinic time, with notes", () => {
    visitPage();
    cy.intercept("POST", "/api/timeblocks", { statusCode: 201, body: {} }).as("add");
    fillForm("2030-12-31", "2030-12-31");
    cy.get("#time-off-all-day").uncheck();
    cy.get("#time-off-start-time").type("09:30");
    cy.get("#time-off-end-time").type("12:00");
    cy.get("#time-off-notes").type("  Conference  ");
    dialogButton("Save").click();
    cy.wait("@add").its("request.body").should("deep.equal", {
      doctor_id: lim.doctor_id,
      start_datetime: "2030-12-31T09:30:00+08:00",
      end_datetime: "2030-12-31T12:00:00+08:00",
      block_reason: "Annual leave",
      notes: "Conference",
    });
  });

  it("checks the form before sending it", () => {
    visitPage();
    cy.intercept("POST", "/api/timeblocks", cy.spy().as("sent"));
    addButton().click();
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Choose a doctor.").should("be.visible");
    cy.get("#time-off-doctor").select(lim.doctor_id);
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Enter a start date and an end date.").should("be.visible");
    cy.get("#time-off-start-date").type("2030-12-24");
    cy.get("#time-off-end-date").type("2030-12-22");
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "The end must be after the start.").should("be.visible");
    cy.get("#time-off-end-date").clear().type("2030-12-24");
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Enter a reason.").should("be.visible");
    cy.get("@sent").should("not.have.been.called");
  });

  it("keeps the form and explains a clash with an appointment", () => {
    visitPage();
    cy.intercept("POST", "/api/timeblocks", {
      statusCode: 409,
      body: { error: "Time block overlaps a confirmed appointment" },
    });
    fillForm();
    dialogButton("Save").click();
    cy.contains('dialog [role="alert"]', "Time block overlaps a confirmed appointment. Reschedule or cancel that appointment first.")
      .should("be.visible");
    cy.get("#time-off-doctor").should("have.value", lim.doctor_id);
    cy.get("#time-off-start-date").should("have.value", "2030-12-22");
    cy.get("#time-off-reason").should("have.value", "Annual leave");
  });

  it("saves once, however often Save is clicked", () => {
    visitPage();
    let requests = 0;
    cy.intercept("POST", "/api/timeblocks", (request) => {
      requests += 1;
      request.reply({ statusCode: 201, delay: 1000, body: {} });
    });
    fillForm();
    dialogButton("Save").dblclick();
    dialogButton("Saving…").should("be.disabled");
    cy.get("dialog").trigger("cancel").should("exist");
    cy.get("dialog").should("not.exist").then(() => expect(requests).to.equal(1));
  });

  it("removes time off after confirmation", () => {
    const state = visitPage([current]);
    cy.intercept("DELETE", "/api/timeblocks/*", (request) => {
      state.blocks = [];
      request.reply({ statusCode: 204 });
    }).as("remove");
    cy.contains("li", "Academic duty").contains("button", "Remove").click();
    cy.get("dialog").should("contain", "Dr Lim").and("contain", "become bookable again");
    dialogButton("Remove").click();
    cy.wait("@remove").its("request.body").should("deep.equal", { confirm: true });
    cy.contains('[role="status"]', "Time off removed for Dr Lim").should("be.visible");
    cy.contains("No current or upcoming time off.").should("be.visible");
    cy.get("#time-off-heading").should("have.focus");
  });

  it("says so when the time off was already removed", () => {
    const state = visitPage([current]);
    cy.intercept("DELETE", "/api/timeblocks/*", (request) => {
      state.blocks = [];
      request.reply({ statusCode: 404, body: { error: "Time block not found" } });
    });
    cy.contains("li", "Academic duty").contains("button", "Remove").click();
    dialogButton("Remove").click();
    cy.get("dialog").should("not.exist");
    cy.contains('[role="status"]', "already removed").should("be.visible");
  });

  it("goes to sign in when the session has expired", () => {
    visitPage();
    cy.intercept("POST", "/api/timeblocks", { statusCode: 401, body: { error: "Authentication required" } });
    fillForm();
    dialogButton("Save").click();
    cy.location("pathname").should("eq", "/login");
  });

  it("fits a phone screen", () => {
    cy.viewport(390, 844);
    visitPage([current, upcoming]);
    const fits = () => cy.document().should((page) => {
      expect(page.documentElement.scrollWidth).to.be.at.most(390);
    });
    fits();
    addButton().click();
    cy.get("#time-off-all-day").uncheck();
    cy.get("#time-off-end-time").should("be.visible");
    cy.get("dialog").should((dialog) => expect(dialog[0].scrollWidth).to.be.at.most(dialog[0].clientWidth));
    fits();
  });

  describe("on the walk-in form", () => {
    function visitWalkIns(timeOff: { statusCode: number; body: object }) {
      stubPage();
      cy.intercept("GET", "/api/timeblocks", timeOff);
      cy.intercept("GET", "/api/rooms", { body: { rooms: [{ room_id: "30000000-0000-4000-8000-000000000001", name: "Room 1" }] } });
      cy.intercept("GET", "/api/appointment-types", { body: { appointment_types: [] } });
      cy.clock(now, ["Date"]);
      cy.visit(`${web}/staff/walk-ins`);
      cy.get("#doctor option").should("have.length", 3);
    }

    it("marks only doctors who are away now, and does not let them be chosen", () => {
      const later = block(4, aminah.doctor_id, "2030-02-10T04:00:00.000Z", "2030-02-10T05:00:00.000Z", "Later today");
      visitWalkIns({ statusCode: 200, body: { timeblocks: [current, later] } });
      cy.contains("#doctor option", "Dr Lim (away)").should("be.disabled");
      cy.contains("#doctor option", "Dr Aminah").should("be.enabled").and("not.contain", "(away)");
    });

    it("keeps working when time off cannot be loaded", () => {
      visitWalkIns({ statusCode: 500, body: { error: "Unable to list time blocks" } });
      cy.get("#doctor").select(lim.doctor_id).should("have.value", lim.doctor_id);
      cy.contains("Unable to list time blocks").should("not.exist");
    });
  });
});
