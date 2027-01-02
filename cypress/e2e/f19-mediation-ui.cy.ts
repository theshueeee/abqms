// F-19 Suspension Mediation Portal. The API is mocked here; f19-mediation-e2e.cy.ts covers the real one.
const web = "http://localhost:3000";

const ids = {
  khairul: "50000000-0000-4000-8000-000000000001",
  jessica: "50000000-0000-4000-8000-000000000002",
  iqbal: "50000000-0000-4000-8000-000000000003",
};

function item(
  id: string,
  name: string,
  ic: string | null,
  status: "active" | "suspended",
  signals: { late_cancellations: number; no_shows: number; reschedules: number; strongest: string | null },
  label: string,
) {
  return {
    patient: {
      patient_id: id,
      full_name: name,
      ic_number: ic,
      phone_number: "+60 12-345 6789",
      email: `${id}@example.com`,
      account_status: status,
    },
    review_status: status,
    signals: { ...signals, window_days: 90 },
    concern: "low",
    last_action: { label, at: "2030-10-12T02:00:00.000Z", by: null },
  };
}

const khairul = item(ids.khairul, "Khairul Anwar", "880214-10-5345", "suspended", { late_cancellations: 4, no_shows: 0, reschedules: 1, strongest: "late_cancellations" }, "Suspended by Aminah");
const jessica = item(ids.jessica, "Jessica Lim", null, "suspended", { late_cancellations: 0, no_shows: 3, reschedules: 0, strongest: "no_shows" }, "System flagged");
const iqbal = item(ids.iqbal, "Muhammad Iqbal", "951122-08-5431", "active", { late_cancellations: 0, no_shows: 0, reschedules: 2, strongest: "reschedules" }, "Warned by Aminah");

const counts = { suggested: 1, suspended: 2 };

function page(items: unknown[], total = items.length, pageNumber = 1) {
  return { items, counts, page: pageNumber, page_size: 10, total };
}

function timeline(source: ReturnType<typeof item>, events: unknown[]) {
  return {
    patient: source.patient,
    review_status: source.review_status,
    signals: source.signals,
    concern: source.concern,
    suggested: false,
    events,
  };
}

const khairulTimeline = timeline(khairul, [
  { type: "suspended", at: "2030-10-12T02:00:00.000Z", source: "Aminah", title: "Account suspended", details: {} },
  {
    type: "late_cancellation",
    at: "2030-10-10T06:45:00.000Z",
    source: "Late Cancellation",
    title: "General Checkup - Dr. Sarah",
    details: { service: "General Checkup", doctor: "Dr. Sarah", reason_text: "Stuck in traffic jam", minutes_before: 15, scheduled_datetime: "2030-10-10T07:00:00.000Z" },
  },
  {
    type: "late_cancellation",
    at: "2030-09-25T05:00:00.000Z",
    source: "Late Cancellation",
    title: "Scaling & Polishing - Dr. Sarah",
    details: { service: "Scaling & Polishing", doctor: "Dr. Sarah", reason_text: null, minutes_before: 60, scheduled_datetime: "2030-09-25T06:00:00.000Z" },
  },
  { type: "flagged", at: "2030-09-20T02:00:00.000Z", source: "System", title: "Flagged automatically", details: { reason: "BR-02 reschedule limit exceeded" } },
]);

const jessicaTimeline = timeline(jessica, [
  { type: "flagged", at: "2030-10-01T02:00:00.000Z", source: "System", title: "Flagged automatically", details: { reason: "BR-02 reschedule limit exceeded" } },
]);

const iqbalTimeline = timeline(iqbal, [
  { type: "warned", at: "2030-10-05T02:00:00.000Z", source: "Aminah", title: "Warning issued", details: {} },
]);

function visitPortal(options: { items?: unknown[]; path?: string } = {}) {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "staff", role: "admin" } } });
  cy.intercept("GET", "/api/accounts/review*", { body: page(options.items ?? [khairul, jessica, iqbal]) }).as("review");
  cy.intercept("GET", `/api/accounts/${ids.khairul}/timeline`, { body: khairulTimeline }).as("khairulTimeline");
  cy.intercept("GET", `/api/accounts/${ids.jessica}/timeline`, { body: jessicaTimeline }).as("jessicaTimeline");
  cy.intercept("GET", `/api/accounts/${ids.iqbal}/timeline`, { body: iqbalTimeline }).as("iqbalTimeline");
  cy.visit(`${web}/staff/compliance${options.path ?? ""}`);
  cy.contains("h1", "Suspension Mediation Portal").should("be.visible");
  cy.wait("@review");
}

const panel = () => cy.get('[role="dialog"]');

describe("F-19 Suspension Mediation Portal", () => {
  it("lists accounts with tabs, counts, IC, signals and last action", () => {
    visitPortal();
    cy.get('[role="tab"][aria-label="Suggested, 1"]').should("have.attr", "aria-selected", "true");
    cy.get('[role="tab"][aria-label="Suspended, 2"]').should("exist");
    cy.get("table").within(() => {
      cy.contains("th", "Issues");
      cy.contains("tr", "Khairul Anwar").within(() => {
        cy.contains("880214-10-5345");
        cy.contains("4 late cancellations");
        cy.contains("Suspended by Aminah");
      });
      cy.contains("tr", "Jessica Lim").within(() => {
        cy.contains("td", "—");
        cy.contains("3 no-shows");
      });
      cy.contains("tr", "Muhammad Iqbal").contains("2 reschedules");
    });
    cy.contains("Showing 1 to 3 of 3 entries");
  });

  it("filters by tab and search, and pages with Next", () => {
    visitPortal();
    cy.get('[role="tab"]').contains("Suspended").click();
    cy.wait("@review").its("request.url").should("include", "status=suspended").and("include", "page=1");

    cy.get('input[type="search"]').type("8");
    cy.wait(500);
    cy.get('input[type="search"]').type("802");
    cy.wait("@review").its("request.url").should("include", "q=8802").and("include", "status=suspended");

    cy.intercept("GET", "/api/accounts/review*", { body: page([], 0) }).as("emptyReview");
    cy.get('input[type="search"]').clear().type("nobody");
    cy.wait("@emptyReview");
    cy.contains('No patients match "nobody".');

    cy.get('input[type="search"]').clear();
    cy.wait("@emptyReview");
    cy.contains("No suspended accounts.");

    cy.intercept("GET", "/api/accounts/review*", { body: page([khairul], 11) }).as("paged");
    cy.get('[role="tab"]').contains("Suggested").click();
    cy.wait("@paged");
    cy.contains("Showing 1 to 10 of 11 entries");
    cy.contains("button", "Next").click();
    cy.wait("@paged").its("request.url").should("include", "page=2");
    cy.location("search").should("include", "page=2");
  });

  it("opens the review panel with the incident timeline", () => {
    visitPortal();
    cy.contains("tr", "Khairul Anwar").click();
    cy.wait("@khairulTimeline");
    panel().should("have.attr", "aria-label", "Mediation review for Khairul Anwar").within(() => {
      cy.contains("h3", "Khairul Anwar").should("have.focus");
      cy.contains("880214-10-5345 • +60 12-345 6789");
      cy.contains("Status: Suspended");
      cy.get("ol li").should("have.length", 4);
      cy.get("ol li").first().contains("Account suspended");
      cy.contains('Reason: “Stuck in traffic jam” (Cancelled 15 mins prior)');
      cy.contains("Reason: None provided (Cancelled 1 hour prior)");
      cy.contains("Flagged automatically");
      cy.contains("BR-02 reschedule limit exceeded");
      cy.get("footer button").should("have.length", 1).and("contain", "Unsuspend Account");
      cy.get("textarea").should("not.exist");
      cy.contains("Escalate to Management").should("not.exist");
    });
    cy.location("search").should("include", `patient=${ids.khairul}`);
    cy.get('[aria-label="Close review"]').click();
    panel().should("not.exist");
    cy.contains("tr", "Khairul Anwar").should("have.focus");
  });

  it("opens a row with the keyboard and shows status-dependent actions", () => {
    visitPortal();
    cy.contains("tr", "Jessica Lim").focus().type("{enter}");
    cy.wait("@jessicaTimeline");
    panel().within(() => {
      cy.contains("Status: Suspended");
      cy.contains("button", "Unsuspend Account");
    });
    cy.get("body").type("{esc}");
    panel().should("not.exist");

    cy.contains("tr", "Muhammad Iqbal").click();
    cy.wait("@iqbalTimeline");
    panel().within(() => {
      cy.contains("Status: Active");
      cy.contains("Warning issued");
      cy.contains("No action needed. Showing history only.");
      cy.get("textarea").should("not.exist");
      cy.get("footer button").should("not.exist");
    });
  });

  it("unsuspends with one click and refreshes", () => {
    visitPortal();
    cy.contains("tr", "Khairul Anwar").click();
    cy.wait("@khairulTimeline");
    cy.intercept("PATCH", `/api/accounts/${ids.khairul}/reinstate`, { body: { action: "reinstated" } }).as("reinstate");
    cy.contains("button", "Unsuspend Account").click();
    cy.wait("@reinstate").its("request.body").should("deep.equal", { expected_status: "suspended" });
    cy.contains('[role="status"]', "Account unsuspended: Khairul Anwar");
    cy.wait("@review");
    cy.wait("@khairulTimeline");
  });

  it("shows a 409 and reloads the panel and table", () => {
    visitPortal();
    cy.contains("tr", "Khairul Anwar").click();
    cy.wait("@khairulTimeline");
    cy.intercept("PATCH", `/api/accounts/${ids.khairul}/reinstate`, {
      statusCode: 409,
      body: { error: "Account changed. Reload and try again." },
    }).as("keep");
    cy.contains("button", "Unsuspend Account").click();
    cy.wait("@keep");
    cy.contains('[role="alert"]', "Account changed. Reload and try again.");
    cy.wait("@review");
    cy.wait("@khairulTimeline");
  });

  it("shows retryable errors for the table and the panel", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "staff", role: "admin" } } });
    cy.intercept("GET", "/api/accounts/review*", { statusCode: 500, body: { error: "Unable to list accounts for review" } }).as("fail");
    cy.visit(`${web}/staff/compliance`);
    cy.contains('[role="alert"]', "Unable to list accounts for review");
    cy.intercept("GET", "/api/accounts/review*", { body: page([khairul]) }).as("review");
    cy.contains("button", "Try again").click();
    cy.wait("@review");
    cy.contains("tr", "Khairul Anwar").should("be.visible");

    cy.intercept("GET", `/api/accounts/${ids.khairul}/timeline`, { statusCode: 500, body: { error: "Unable to load the timeline" } });
    cy.contains("tr", "Khairul Anwar").click();
    panel().contains('[role="alert"]', "Unable to load the timeline");
    cy.intercept("GET", `/api/accounts/${ids.khairul}/timeline`, { body: khairulTimeline }).as("retry");
    panel().contains("button", "Try again").click();
    cy.wait("@retry");
    panel().contains("Status: Suspended");
  });

  it("shows empty states per tab", () => {
    visitPortal({ items: [] });
    cy.contains("No suggested accounts right now.");
    cy.get('[role="tab"]').contains("Suspended").click();
    cy.contains("No suspended accounts.");
  });

  it("sends patients to their dashboard and expired sessions to login", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient", role: "patient" } } });
    cy.intercept("GET", "/api/appointments*", { body: { appointments: [] } });
    cy.intercept("GET", "/api/accounts/review*", cy.spy().as("reviewSpy"));
    cy.visit(`${web}/staff/compliance`);
    cy.location("pathname").should("eq", "/patient/dashboard");
    cy.get("@reviewSpy").should("not.have.been.called");

    cy.intercept("GET", "/api/auth/me", { statusCode: 401, body: { error: "Authentication required" } });
    cy.visit(`${web}/staff/compliance`);
    cy.location("pathname").should("eq", "/login");
  });

  it("fits a 390px screen with cards and a full-screen sheet", () => {
    cy.viewport(390, 844);
    visitPortal();
    cy.get("table").should("not.be.visible");
    cy.contains("ul li button", "Khairul Anwar").should("be.visible").click();
    cy.wait("@khairulTimeline");
    panel().contains("button", "← Back").should("be.visible");
    cy.window().then((win) => {
      expect(win.document.documentElement.scrollWidth).to.be.at.most(win.innerWidth);
    });
    panel().contains("button", "← Back").click();
    panel().should("not.exist");
    cy.window().then((win) => {
      expect(win.document.documentElement.scrollWidth).to.be.at.most(win.innerWidth);
    });
  });
});
