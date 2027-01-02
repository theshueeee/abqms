// Mocked: every state of the dashboard check-in, and a missed visit that stays a no-show (OQ-24).
const web = "http://localhost:3000";
const id = "40000000-0000-4000-8000-000000000001";

const appointment = {
  appointment_id: id,
  doctor_id: "doctor-1",
  // 1:00 PM clinic time on the mocked day.
  scheduled_datetime: "2030-02-10T05:00:00.000Z",
  status: "confirmed",
  appointment_type: { appointment_type: "General Checkup" },
  doctor: { full_name: "Dr Aminah" },
};

const at = (hour: number, minute = 0) => Date.UTC(2030, 1, 10, hour - 8, minute);

function visit(time: number, path = "/patient/dashboard") {
  cy.clock(time, ["Date"]);
  cy.visit(`${web}${path}`);
}

function mockCheckIn(response: Record<string, unknown>) {
  cy.intercept("POST", `/api/appointments/${id}/checkin`, response).as("checkin");
}

const checkedIn = { statusCode: 200, body: { appointment: { ...appointment, status: "checked_in" } } };
const missed = {
  statusCode: 409,
  body: {
    error: "Check-in window has passed",
    appointment: { ...appointment, status: "no_show" },
    reschedule_required: true,
  },
};

const card = () => cy.contains('section[aria-labelledby="upcoming-heading"] li', "General Checkup");

describe("F-05 patient check-in", () => {
  beforeEach(() => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient-id", role: "patient" } } });
    cy.intercept("GET", "/api/appointments", { body: { appointments: [appointment] } });
    cy.intercept("GET", "/api/appointments/policy-limits", {
      body: { limit: 5, window_days: 30, used: 0, remaining: 5 },
    });
    cy.intercept("GET", "/api/queue/live/*", { statusCode: 404, body: { error: "No active queue ticket found for today" } });
  });

  it("says when check-in opens, 15 minutes before the start time", () => {
    visit(at(12, 44));
    card().should("contain", "Check-in opens at 12:45 PM");
    card().contains("button", "Check in").should("not.exist");
  });

  it("offers check-in once it opens, without a reload", () => {
    visit(at(12, 44));
    card().should("contain", "Check-in opens at 12:45 PM");
    cy.clock().then((clock) => clock.setSystemTime(at(12, 45)));
    cy.contains("button", "Check in", { timeout: 10000 }).should("be.visible");
  });

  it("follows the API's clock when this device's clock is on another day", () => {
    cy.intercept("GET", "/api/appointments", {
      body: { appointments: [appointment], now: new Date(at(12, 44)).toISOString() },
    });
    visit(Date.UTC(2030, 1, 8, 1));
    card().should("contain", "Check-in opens at 12:45 PM");
    cy.intercept("GET", "/api/appointments", {
      body: { appointments: [appointment], now: new Date(at(12, 50)).toISOString() },
    });
    cy.contains("button", "Check in", { timeout: 15000 }).should("be.visible");
  });

  for (const [name, time] of [["15 minutes before", at(12, 45)], ["at the start time", at(13)], ["15 minutes after", at(13, 15)]] as const) {
    it(`checks in ${name} and links to the live queue`, () => {
      mockCheckIn(checkedIn);
      visit(time);
      card().contains("button", "Check in").click();
      cy.wait("@checkin");
      card().should("contain", "You're checked in.").and("contain", "Checked in");
      card().contains("button", "Check in").should("not.exist");
      card().contains("a", "View live queue").should("have.attr", "href", "/patient/queue");
    });
  }

  it("lets the server decide after the window, then offers only a new booking", () => {
    mockCheckIn(missed);
    visit(at(13, 40));
    card().contains("button", "Check in").click();
    cy.wait("@checkin");
    card().should("contain", "Check-in window has passed").and("contain", "Missed");
    card().contains("button", "Check in").should("not.exist");
    card().contains("a", "Book a new time").should("have.attr", "href", "/patient/book");
    card().contains("a", "Cancel appointment").should("not.exist");
  });

  it("shows a visit the server already marked missed today, with a new booking only", () => {
    cy.intercept("GET", "/api/appointments", { body: { appointments: [{ ...appointment, status: "no_show" }] } });
    visit(at(13, 40));
    card().should("contain", "Missed").and("contain", "recorded as missed");
    card().contains("button", "Check in").should("not.exist");
    card().contains("a", "Book a new time").should("have.attr", "href", "/patient/book");
    card().contains("a", "Cancel appointment").should("not.exist");
  });

  it("leaves a missed visit from an earlier day off the dashboard", () => {
    cy.intercept("GET", "/api/appointments", {
      body: { appointments: [{ ...appointment, status: "no_show", scheduled_datetime: "2030-02-09T05:00:00.000Z" }] },
    });
    visit(at(13));
    cy.contains("No upcoming appointments.").should("be.visible");
  });

  it("shows the server's message when it refuses an early check-in, and keeps the button", () => {
    mockCheckIn({ statusCode: 409, body: { error: "Check-in opens 15 minutes before the scheduled time", appointment } });
    visit(at(13));
    card().contains("button", "Check in").click();
    card().should("contain", "Check-in opens 15 minutes before the scheduled time");
    card().contains("button", "Check in").should("be.enabled");
  });

  it("keeps the button after a server error so the patient can try again", () => {
    mockCheckIn({ statusCode: 500, body: { error: "Unable to check in appointment" } });
    visit(at(13));
    card().contains("button", "Check in").click();
    card().should("contain", "Unable to check in appointment");
    mockCheckIn(checkedIn);
    card().contains("button", "Check in").click();
    card().should("contain", "You're checked in.");
  });

  it("sends an ended session to the login page", () => {
    mockCheckIn({ statusCode: 401, body: { error: "Authentication required" } });
    visit(at(13));
    card().contains("button", "Check in").click();
    cy.location("pathname").should("eq", "/login");
  });

  it("leaves a confirmed visit from an earlier day off the dashboard", () => {
    cy.intercept("GET", "/api/appointments", {
      body: { appointments: [{ ...appointment, scheduled_datetime: "2030-02-09T05:00:00.000Z" }] },
    });
    visit(at(13));
    cy.contains("No upcoming appointments.").should("be.visible");
  });

  describe("a missed visit can't be cancelled", () => {
    beforeEach(() => {
      cy.intercept("GET", "/api/appointments", { body: { appointments: [{ ...appointment, status: "no_show" }] } });
      cy.intercept("GET", "/api/cancellation-reasons", {
        body: { cancellation_reasons: [{ reason_id: "reason-1", reason_text: "Feeling unwell" }] },
      });
    });

    it("is not offered even when linked directly", () => {
      cy.intercept("PATCH", "/api/appointments/*/cancel", cy.spy().as("cancel"));
      visit(at(13, 40), `/patient/cancel?appointment=${id}`);
      cy.contains("No upcoming appointments to cancel.").should("be.visible");
      cy.contains("General Checkup").should("not.exist");
      cy.get("@cancel").should("not.have.been.called");
    });
  });
});
