// Mocked: every state of the live queue page and the dashboard card.
const web = "http://localhost:3000";

const appointment = {
  appointment_id: "appointment-1",
  doctor_id: "doctor-1",
  // The mocked browser clock below is this same clinic day.
  scheduled_datetime: "2030-02-10T02:30:00.000Z",
  status: "checked_in",
  appointment_type: { appointment_type: "General Checkup" },
  doctor: { full_name: "Dr Aminah" },
  patient: { full_name: "Nur Aisyah" },
};

function queue(status = "waiting", ahead = 3, extra: Record<string, unknown> = {}) {
  const others = Array.from({ length: ahead }, (_, index) => ({
    queue_number: `B-0${11 + index}`,
    status: index === 0 ? "in_progress" : "waiting",
    is_you: false,
  }));
  return {
    queue_date: "2030-02-10",
    active_ticket_count: ahead + 1,
    now_serving: ahead ? "B-011" : status === "waiting" ? null : "B-014",
    up_next: [...others, { queue_number: "B-014", status, is_you: true }],
    ticket: {
      room: "Room 2",
      queue_number: "B-014",
      status,
      position: ahead + 1,
      distance_to_turn: ahead,
      estimated_wait_minutes: ahead * 30,
      is_emergency_override: false,
      ...extra,
    },
  };
}

const noTicket = { statusCode: 404, body: { error: "No active queue ticket found for today" } };

function visit(path = "/patient/queue") {
  cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);
  cy.visit(`${web}${path}`);
}

function mockAppointments(appointments: unknown[] = [appointment]) {
  cy.intercept("GET", "/api/appointments", { body: { appointments } }).as("appointments");
}

describe("F-08 live queue page", () => {
  beforeEach(() => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient-id", role: "patient" } } });
    cy.intercept("GET", "/api/appointments/policy-limits", {
      body: { limit: 5, window_days: 30, used: 0, remaining: 5 },
    });
    mockAppointments();
  });

  it("shows the ticket, room, number being served and Up Next while waiting", () => {
    cy.intercept("GET", "/api/queue/live/doctor-1", { delay: 500, body: queue() });
    visit();
    cy.contains('[role="status"]', "Loading your queue...").should("be.visible");
    cy.contains("h1", "Live Queue Ticket Tracker").should("be.visible");
    cy.contains("section", "Now serving").should("contain", "B-011");
    cy.contains("section", "Your Ticket")
      .should("contain", "B-014")
      .and("contain", "Nur Aisyah")
      .and("contain", "3 patients ahead")
      .and("contain", "~90 min wait")
      .and("contain", "Room: Room 2");
    cy.get('section[aria-labelledby="up-next"] li').should("have.length", 4);
    cy.get('section[aria-labelledby="up-next"] li').last().should("contain", "YOU").and("contain", "B-014");
    cy.get('[aria-live="polite"]').should("have.text", "Your ticket B-014: Waiting");
    cy.get('nav a[aria-label="Queue"]').should("have.attr", "aria-current", "page");
  });

  it("finds today's ticket by the API's clock when this device's clock is on another day", () => {
    cy.intercept("GET", "/api/appointments", {
      body: { appointments: [appointment], now: "2030-02-10T03:00:00.000Z" },
    });
    cy.intercept("GET", "/api/queue/live/doctor-1", { body: queue() });
    cy.clock(Date.UTC(2030, 1, 8, 3), ["Date"]);
    cy.visit(`${web}/patient/queue`);
    cy.contains("section", "Your Ticket").should("contain", "B-014");
  });

  it("says the patient is next, and that no one is being served, when no one is ahead", () => {
    cy.intercept("GET", "/api/queue/live/doctor-1", { body: queue("waiting", 0) }).as("live");
    visit();
    cy.contains("section", "Now serving").should("contain", "No one is being served right now");
    cy.contains("section", "Your Ticket")
      .should("contain", "You're next")
      .and("not.contain", "patients ahead")
      .and("not.contain", "min wait");
    // The name is kept on later polls, which no longer read the appointments.
    cy.wait(["@live", "@live"], { timeout: 12000 });
    cy.contains("section", "Your Ticket").should("contain", "Nur Aisyah");
  });

  it("shows a change after one poll, then called and in progress", () => {
    let current = queue("waiting", 1, { room: null });
    cy.intercept("GET", "/api/queue/live/doctor-1", (request) => request.reply(current));
    visit();
    cy.contains("1 patient ahead").should("be.visible");
    cy.contains("Room:").should("not.exist");
    cy.then(() => { current = queue("called", 0); });
    cy.contains("It's your turn. Please go in now.", { timeout: 8000 }).should("be.visible");
    cy.contains("patients ahead").should("not.exist");
    cy.get('[aria-live="polite"]').should("have.text", "Your ticket B-014: Called");
    cy.then(() => { current = queue("in_progress", 0); });
    cy.contains("Your visit is in progress.", { timeout: 8000 }).should("be.visible");
  });

  it("shows no active ticket without one, and looks again until there is one", () => {
    mockAppointments([]);
    cy.intercept("GET", "/api/queue/live/doctor-1", { body: queue() });
    visit();
    cy.contains("No active queue ticket").should("be.visible");
    cy.then(() => mockAppointments());
    cy.contains("B-014", { timeout: 8000 }).should("be.visible");
  });

  it("uses the newest of today's visits that still has a ticket", () => {
    mockAppointments([
      appointment,
      { ...appointment, appointment_id: "a-2", doctor_id: "doctor-2", scheduled_datetime: "2030-02-10T02:45:00.000Z" },
      { ...appointment, appointment_id: "a-3", doctor_id: "doctor-3", scheduled_datetime: "2030-02-09T02:45:00.000Z" },
    ]);
    cy.intercept("GET", "/api/queue/live/doctor-2", noTicket).as("newest");
    cy.intercept("GET", "/api/queue/live/doctor-1", { body: queue() });
    cy.intercept("GET", "/api/queue/live/doctor-3", cy.spy().as("yesterday"));
    visit();
    cy.wait("@newest");
    cy.contains("B-014").should("be.visible");
    cy.get("@yesterday").should("not.have.been.called");
  });

  it("looks for the doctor again when the ticket disappears", () => {
    let finished = false;
    cy.intercept("GET", "/api/queue/live/doctor-1", (request) =>
      request.reply(finished ? noTicket : { body: queue() }));
    visit();
    cy.contains("B-014").should("be.visible");
    cy.then(() => { finished = true; });
    cy.contains("No active queue ticket", { timeout: 8000 }).should("be.visible");
  });

  it("offers Try again when the first load fails", () => {
    let failing = true;
    cy.intercept("GET", "/api/queue/live/doctor-1", (request) =>
      request.reply(failing ? { statusCode: 500, body: { error: "Unable to load live queue" } } : { body: queue() }));
    visit();
    cy.contains('[role="alert"]', "Unable to load live queue").should("be.visible");
    cy.then(() => { failing = false; });
    cy.contains("button", "Try again").click();
    cy.contains("B-014").should("be.visible");
  });

  it("keeps the last data and marks it out of date when a later poll fails", () => {
    let failing = false;
    cy.intercept("GET", "/api/queue/live/doctor-1", (request) =>
      request.reply(failing ? { statusCode: 500, body: { error: "Unavailable" } } : { body: queue() }));
    visit();
    cy.contains("B-014").should("be.visible");
    cy.then(() => { failing = true; });
    cy.contains("This may be out of date.", { timeout: 8000 }).should("be.visible");
    cy.contains("3 patients ahead").should("be.visible");
    cy.then(() => { failing = false; });
    cy.contains("This may be out of date.", { timeout: 8000 }).should("not.exist");
  });

  it("goes to the login page when the session ends", () => {
    cy.intercept("GET", "/api/queue/live/doctor-1", { statusCode: 401, body: { error: "Authentication required" } });
    visit();
    cy.location("pathname").should("eq", "/login");
  });

  it("pauses while the tab is hidden and refreshes as soon as it is visible", () => {
    let hidden = false;
    let requests = 0;
    cy.intercept("GET", "/api/queue/live/doctor-1", (request) => {
      requests += 1;
      request.reply(queue());
    });
    visit();
    cy.contains("B-014").should("be.visible");
    cy.document().then((document) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    let paused = 0;
    cy.wait(500).then(() => { paused = requests; });
    cy.wait(6000).then(() => expect(requests).to.equal(paused));
    cy.document().then((document) => {
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // Sooner than the 5-second interval.
    cy.wrap(null, { timeout: 2000 }).should(() => expect(requests).to.equal(paused + 1));
  });

  it("stops polling after leaving the page", () => {
    let requests = 0;
    cy.intercept("GET", "/api/queue/live/doctor-1", (request) => {
      requests += 1;
      request.reply(queue());
    });
    visit();
    cy.contains("B-014").should("be.visible");
    cy.get('nav a[aria-label="Book"]').click();
    cy.location("pathname").should("eq", "/patient/book");
    let afterLeaving = 0;
    cy.wait(500).then(() => { afterLeaving = requests; });
    cy.wait(6000).then(() => expect(requests).to.equal(afterLeaving));
  });

  it("fits a 390px screen", () => {
    cy.viewport(390, 844);
    cy.intercept("GET", "/api/queue/live/doctor-1", { body: queue("waiting", 5) });
    visit();
    cy.contains("Your Ticket").should("be.visible");
    cy.document().then((document) => {
      expect(document.documentElement.scrollWidth).to.be.at.most(390);
    });
  });

  it("shows live data on the dashboard card with a link to the queue", () => {
    cy.intercept("GET", "/api/queue/live/doctor-1", { body: queue() });
    visit("/patient/dashboard");
    cy.contains("section", "Active queue")
      .should("contain", "Waiting")
      .and("contain", "B-014")
      .and("contain", "3 patients ahead of you")
      .and("not.contain", "min wait")
      .and("contain", "Room: Room 2");
    cy.contains("a", "View Live Queue").click();
    cy.location("pathname").should("eq", "/patient/queue");
  });

  it("says the patient is next on the dashboard card, and fits a phone", () => {
    cy.viewport(375, 740);
    cy.intercept("GET", "/api/queue/live/doctor-1", { body: queue("waiting", 0) });
    visit("/patient/dashboard");
    cy.contains("section", "Active queue").contains("p", /^You're next$/).should("be.visible");
    cy.document().then((doc) => expect(doc.documentElement.scrollWidth).to.be.at.most(375));
  });

  it("greets the patient by name on the dashboard", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient-id", role: "patient", full_name: "Nur Aisyah" } } });
    mockAppointments([]);
    visit("/patient/dashboard");
    cy.contains("h1", "Hello, Nur Aisyah").should("be.visible");
  });

  it("offers booking on the dashboard card when there is no ticket", () => {
    mockAppointments([]);
    visit("/patient/dashboard");
    cy.contains("section", "Queue status").should("contain", "You get a queue number when you check in for your appointment.");
    cy.contains("h2", "No queue ticket yet").should("be.visible");
    cy.contains("a", "Book an appointment").should("be.visible");
  });
});
