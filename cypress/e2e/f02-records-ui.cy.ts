// Mocked: the patient records page and every way into it.
const web = "http://localhost:3000";

function record(id: string, extra: Record<string, unknown> = {}) {
  return {
    appointment_id: id,
    scheduled_datetime: "2030-03-05T06:00:00.000Z",
    status: "confirmed",
    booking_channel: "online",
    appointment_type: { appointment_type: "General Checkup" },
    doctor: { full_name: "Dr Aminah" },
    cancellation_reason: null,
    queue_ticket: null,
    parent: null,
    follow_ups: [],
    reschedule_logs: [],
    ...extra,
  };
}

const history = [
  record("future", {
    reschedule_logs: [{
      old_scheduled_datetime: "2030-03-01T05:00:00.000Z",
      new_scheduled_datetime: "2030-03-05T06:00:00.000Z",
      reason: "Exam week",
      rescheduled_at: "2030-02-01T00:00:00.000Z",
    }],
  }),
  // Earlier today on the mocked clock: still upcoming.
  record("today", {
    scheduled_datetime: "2030-02-10T02:30:00.000Z",
    status: "checked_in",
    booking_channel: "walk_in",
    queue_ticket: { queue_number: "B-014", queue_status: "waiting" },
  }),
  record("cancelled", {
    status: "cancelled",
    appointment_type: { appointment_type: "Scaling" },
    cancellation_reason: { reason_text: "Feeling better" },
  }),
  record("old", {
    scheduled_datetime: "2029-12-01T05:00:00.000Z",
    status: "no_show",
    appointment_type: { appointment_type: "Filling" },
    doctor: { full_name: "Dr Gone" },
  }),
];

function visit(path = "/patient/records") {
  cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);
  cy.visit(`${web}${path}`);
}

function mockRecords(records: unknown[]) {
  cy.intercept("GET", "/api/patients/me/records", { body: { records } }).as("records");
}

describe("F-02 patient records", () => {
  beforeEach(() => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient-id", role: "patient" } } });
    cy.intercept("GET", "/api/appointments", { body: { appointments: [] } });
    cy.intercept("GET", "/api/appointments/policy-limits", {
      body: { limit: 5, window_days: 30, used: 0, remaining: 5 },
    });
  });

  it("separates upcoming from past visits and shows their details", () => {
    mockRecords(history);
    visit();
    cy.contains("h1", "My Records").should("be.visible");
    cy.get('nav[aria-label="Patient navigation"] [aria-current="page"]').should("contain", "Records");

    cy.get('section[aria-labelledby="upcoming-visits"]').within(() => {
      cy.get("ul.grid > li").should("have.length", 2);
      cy.contains("li", "Reschedule history")
        .should("contain", "Moved from Fri, 1 March 2030, 1:00 PM to Tue, 5 March 2030, 2:00 PM")
        .and("contain", "Reason: Exam week");
      cy.contains("li", "Checked in")
        .should("contain", "Walk-in")
        .and("contain", "Queue number B-014 · Waiting");
    });
    cy.get('section[aria-labelledby="past-visits"]').within(() => {
      cy.get("ul.grid > li").should("have.length", 2);
      cy.contains("li", "Scaling").should("contain", "Cancelled").and("contain", "Cancellation reason: Feeling better");
      cy.contains("li", "Filling").should("contain", "Missed").and("contain", "Dr Gone");
    });
  });

  it("shows loading, then an empty state", () => {
    cy.intercept("GET", "/api/patients/me/records", { delay: 500, body: { records: [] } });
    visit();
    cy.contains('[role="status"]', "Loading your records...").should("be.visible");
    cy.contains("You have no records yet.").should("be.visible");
    cy.contains("a", "Book an appointment").should("have.attr", "href", "/patient/book");
  });

  it("shows an error and loads again on retry", () => {
    cy.intercept("GET", "/api/patients/me/records", {
      statusCode: 500,
      body: { error: "Unable to load your records" },
    });
    visit();
    cy.contains('[role="alert"]', "Unable to load your records").should("be.visible");
    mockRecords(history);
    cy.contains("button", "Try again").click();
    cy.contains("h2", "Upcoming visits").should("be.visible");
  });

  it("sends an ended session to the login page", () => {
    cy.intercept("GET", "/api/patients/me/records", { statusCode: 401, body: { error: "Authentication required" } });
    visit();
    cy.location("pathname").should("eq", "/login");
  });

  for (const [name, selector] of [
    ["My Records", 'a:contains("My Records")'],
    ["View All", 'a:contains("View All")'],
    ["Records", 'nav[aria-label="Patient navigation"] a:contains("Records")'],
    ["mobile Records", 'nav[aria-label="Mobile patient navigation"] a[aria-label="Records"]'],
  ]) {
    it(`opens from the dashboard's ${name} link`, () => {
      mockRecords([]);
      // The sidebar only shows on wide screens.
      if (name === "Records") cy.viewport(1280, 720);
      visit("/patient/dashboard");
      cy.get(selector).click();
      cy.location("pathname").should("eq", "/patient/records");
    });
  }
});
