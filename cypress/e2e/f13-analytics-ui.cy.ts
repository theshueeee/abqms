// F-13 Admin Analytics. The API is mocked here; analytics.integration.test.ts covers the real one.
const web = "http://localhost:3000";
const TODAY = "2030-02-13"; // Wednesday; the browser clock is pinned to 12:00 clinic time that day.

function dashboard(overrides: Record<string, unknown> = {}) {
  return {
    date: TODAY,
    week: { start: "2030-02-11", end: "2030-02-17" },
    window: { start: "2030-01-21", end: "2030-02-17" },
    kpis: {
      walk_ins: { count: 47, baseline_avg: 42, delta_pct: 12 },
      no_show: { rate: 8.3, no_shows: 1, due: 12, target: 5 },
    },
    daily_volume: [
      { date: "2030-02-11", weekday: 1, total: 30, online: 8, walk_in: 22, no_shows: 1 },
      { date: "2030-02-12", weekday: 2, total: 34, online: 9, walk_in: 25, no_shows: 2 },
      { date: "2030-02-13", weekday: 3, total: 59, online: 12, walk_in: 47, no_shows: 1 },
      { date: "2030-02-14", weekday: 4, total: 0, online: 0, walk_in: 0, no_shows: 0 },
      { date: "2030-02-15", weekday: 5, total: 0, online: 0, walk_in: 0, no_shows: 0 },
    ],
    visits_by_doctor: {
      total: 123,
      doctors: [
        { doctor_id: "d1", name: "Dr. Aisha Rahman", visits: 70 },
        { doctor_id: "d2", name: "Dr. Daniel Tan", visits: 53 },
      ],
    },
    cancel_vs_reschedule: [
      { week_start: "2030-01-21", cancellations: 4, reschedules: 6 },
      { week_start: "2030-01-28", cancellations: 3, reschedules: 7 },
      { week_start: "2030-02-04", cancellations: 5, reschedules: 5 },
      { week_start: "2030-02-11", cancellations: 8, reschedules: 4 },
    ],
    ...overrides,
  };
}

const emptyDashboard = () =>
  dashboard({
    kpis: {
      walk_ins: { count: 0, baseline_avg: 0, delta_pct: null },
      no_show: { rate: 0, no_shows: 0, due: 0, target: 5 },
    },
    daily_volume: [1, 2, 3, 4, 5].map((weekday) => ({ date: `2030-02-1${weekday}`, weekday, total: 0, online: 0, walk_in: 0, no_shows: 0 })),
    visits_by_doctor: { total: 0, doctors: [] },
    cancel_vs_reschedule: ["2030-01-21", "2030-01-28", "2030-02-04", "2030-02-11"].map((week_start) => ({ week_start, cancellations: 0, reschedules: 0 })),
  });

function stubAdmin() {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role: "admin" } } });
}

function visitReports(body: unknown = dashboard()) {
  stubAdmin();
  cy.intercept({ method: "GET", pathname: "/api/analytics/dashboard" }, { body }).as("dashboard");
  cy.clock(Date.parse(`${TODAY}T04:00:00.000Z`), ["Date"]);
  cy.visit(`${web}/staff/reports`);
  cy.wait("@dashboard");
}

describe("F-13 analytics page", () => {
  it("loads today's figures and shows the two KPI tiles", () => {
    visitReports();
    cy.get("@dashboard").its("request.query").should("deep.equal", { date: TODAY });
    cy.contains("h1", "Operations Overview");
    cy.contains("Admin Analytics");
    cy.get("nav[aria-label='Staff navigation'] a[aria-current='page']").first().should("contain", "Reports");
    cy.get("[data-testid=report-date-button]").should("contain", "Today");

    cy.get("[data-testid=kpi-walk-ins]").should("contain", "Today's Walk-ins").and("contain", "47").and("contain", "+12% from avg");
    cy.get("[data-testid=kpi-no-show]").should("contain", "8.3%").and("contain", "1 of 12 due bookings");
    cy.get("[data-testid=no-show-target]").should("contain", "Above target 5%").and("have.class", "text-amber-700");
    cy.get(".kpi-tile").should("have.length", 2);
  });

  it("shows the calm states: within target, no baseline", () => {
    visitReports(
      dashboard({
        kpis: {
          walk_ins: { count: 5, baseline_avg: 0, delta_pct: null },
          no_show: { rate: 4.2, no_shows: 1, due: 24, target: 5 },
        },
      }),
    );
    cy.get("[data-testid=kpi-walk-ins]").should("contain", "No baseline yet");
    cy.get("[data-testid=no-show-target]").should("contain", "Within target 5%").and("have.class", "text-teal-800");
  });

  it("reloads every panel for another day and can go back to today", () => {
    visitReports();
    cy.intercept({ method: "GET", pathname: "/api/analytics/dashboard", query: { date: "2030-02-11" } }, {
      body: dashboard({ date: "2030-02-11", kpis: { ...dashboard().kpis, walk_ins: { count: 22, baseline_avg: 20, delta_pct: 10 } } }),
    }).as("monday");
    cy.get("#report-date").type("2030-02-11", { force: true });
    cy.wait("@monday");
    cy.get("[data-testid=report-date-button]").should("contain", "Mon 11 Feb 2030");
    cy.get("[data-testid=kpi-walk-ins]").should("contain", "Walk-ins, Mon 11 Feb").and("contain", "22");
    cy.contains("button", "Back to today").click();
    cy.wait("@dashboard").its("request.query.date").should("equal", TODAY);
    cy.get("[data-testid=report-date-button]").should("contain", "Today");
  });

  it("gives every chart a table of its numbers and a legend", () => {
    visitReports();
    cy.get("[data-testid=volume-chart]").within(() => {
      cy.contains("Daily Patient Volume");
      cy.contains(".recharts-legend-wrapper", "Total").and("contain", "No-shows");
      cy.get("table caption").should("contain", "Daily patient volume");
      cy.contains("table tr", "Wed 13 Feb 2030").should("contain", "59").and("contain", "47");
      cy.get("svg.recharts-surface").should("exist");
    });
    cy.get("[data-testid=doctor-donut]").within(() => {
      cy.contains("Visits by doctor");
      cy.contains("123");
      cy.contains("li", "Dr. Aisha Rahman").should("contain", "70 (57%)");
      cy.contains("li", "Dr. Daniel Tan").should("contain", "53 (43%)");
    });
    cy.get("[data-testid=cancel-chart]").within(() => {
      cy.contains("Cancel vs Reschedule");
      cy.contains(".recharts-legend-wrapper", "Cancel").and("contain", "Reschedule");
      cy.contains("table tr", "W4 (from Mon 11 Feb 2030)").should("contain", "8").and("contain", "4");
    });
  });

  it("groups doctors beyond the fifth as Others", () => {
    const doctors = Array.from({ length: 7 }, (_, index) => ({ doctor_id: `d${index}`, name: `Doctor ${index + 1}`, visits: 10 - index }));
    visitReports(dashboard({ visits_by_doctor: { total: doctors.reduce((sum, doctor) => sum + doctor.visits, 0), doctors } }));
    cy.get("[data-testid=doctor-donut] li").should("have.length", 6).last().should("contain", "Others").and("contain", "9");
  });

  it("renders a zeroed dashboard for an empty period", () => {
    visitReports(emptyDashboard());
    cy.get("[data-testid=kpi-walk-ins]").should("contain", "0");
    cy.get("[data-testid=kpi-no-show]").should("contain", "0.0%");
    cy.contains("No visits in this period");
    cy.contains("No visits this week");
  });

  it("shows an error with retry and no stale figures", () => {
    stubAdmin();
    let calls = 0;
    cy.intercept({ method: "GET", pathname: "/api/analytics/dashboard" }, (request) => {
      calls += 1;
      if (calls === 1) request.reply({ statusCode: 500, body: { error: "Unable to load analytics" } });
      else request.reply({ body: dashboard() });
    }).as("dashboard");
    cy.clock(Date.parse(`${TODAY}T04:00:00.000Z`), ["Date"]);
    cy.visit(`${web}/staff/reports`);
    cy.contains("[role=alert]", "Unable to load analytics");
    cy.get("[data-testid=reports-body]").should("not.exist");
    cy.contains("button", "Export Report").should("be.disabled");
    cy.contains("button", "Try again").click();
    cy.get("[data-testid=kpi-walk-ins]").should("contain", "47");
  });

  it("sends a patient to their dashboard", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "p1", role: "patient" } } });
    cy.intercept({ method: "GET", pathname: "/api/analytics/dashboard" }, cy.spy().as("analytics"));
    cy.visit(`${web}/staff/reports`);
    cy.location("pathname").should("eq", "/patient/dashboard");
    cy.get("@analytics").should("not.have.been.called");
  });

  it("stacks on a phone: tiles side by side, charts below", () => {
    cy.viewport(390, 844);
    visitReports();
    cy.get("[data-testid=kpi-walk-ins]").then(($first) => {
      cy.get("[data-testid=kpi-no-show]").then(($second) => {
        expect($second.offset()!.top).to.be.closeTo($first.offset()!.top, 2);
      });
    });
    cy.document().then((doc) => {
      expect(doc.documentElement.scrollWidth).to.be.at.most(390);
    });
  });

  it("Export Report opens the print dialog", () => {
    visitReports();
    cy.window().then((win) => cy.stub(win, "print").as("print"));
    cy.contains("button", "Export Report").click();
    cy.get("@print").should("have.been.calledOnce");
  });
});
