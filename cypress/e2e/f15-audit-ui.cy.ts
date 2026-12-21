// F-15 System Audit Logs. The API is mocked here; audit.integration.test.ts covers the real one.
const web = "http://localhost:3000";

function entry(index: number, overrides: Record<string, unknown> = {}) {
  return {
    log_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    created_at: "2030-02-10T06:32:01.000Z", // 14:32:01 in clinic time
    actor_type: "staff",
    actor_id: "20000000-0000-4000-8000-000000000001",
    actor_name: "Dr. J. Smith",
    event: "appointment.book",
    module: "appointments",
    action: "POST",
    resource: "/appointments",
    ip_address: "192.168.1.105",
    details: { appointment_id: "50000000-0000-4000-8000-000000000001", on_behalf: true },
    ...overrides,
  };
}

const firstPage = [
  entry(1),
  entry(2, {
    actor_name: "SysAdmin_01",
    event: "queue.emergency_override",
    module: "queue",
    resource: "/queue/emergency-override",
    ip_address: "10.0.0.42",
  }),
  entry(3, { actor_type: "patient", actor_name: "M. Johnson", event: "auth.login", module: "authentication", resource: "/auth/login" }),
  entry(4, { actor_type: "system", actor_id: null, actor_name: "System", event: "account.system_flag", module: "account_review", ip_address: null }),
];

function stubAdmin() {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role: "admin" } } });
}

describe("F-15 audit logs page", () => {
  it("shows the trail with action badges, modules and IP addresses", () => {
    stubAdmin();
    cy.intercept({ method: "GET", pathname: "/api/audit-logs" }, { body: { entries: firstPage, page: 1, page_size: 20, total: 142 } }).as("logs");
    cy.visit(`${web}/staff/audit`);
    cy.wait("@logs").its("request.query").should("include", { page: "1", page_size: "20" });

    cy.contains("h1", "System Audit Logs");
    cy.get("nav[aria-label='Staff navigation'] a[aria-current='page']").first().should("contain", "Audit logs");
    cy.get("table tbody tr").first().within(() => {
      cy.contains("2030-02-10 14:32:01");
      cy.contains("Dr. J. Smith");
      cy.contains("Created").should("have.class", "bg-emerald-100");
      cy.contains("Appointments");
      cy.contains("192.168.1.105");
    });
    cy.contains("table tr", "SysAdmin_01").within(() => {
      cy.contains("Override").should("have.class", "bg-rose-100");
      cy.contains("Queue Master");
    });
    cy.contains("table tr", "M. Johnson").should("contain", "Login Success").and("contain", "Authentication");
    cy.contains("table tr", "System").should("contain", "—");

    cy.contains("Showing 1 to 4 of 142 entries");
    cy.get("nav[aria-label='Audit log pages']").within(() => {
      cy.contains("button", "1").should("have.attr", "aria-current", "page");
      cy.contains("button", "8");
      cy.contains("…");
    });
  });

  it("expands a row to show its details", () => {
    stubAdmin();
    cy.intercept({ method: "GET", pathname: "/api/audit-logs" }, { body: { entries: firstPage, page: 1, page_size: 20, total: 4 } });
    cy.visit(`${web}/staff/audit`);
    cy.contains("button", "Dr. J. Smith").click().should("have.attr", "aria-expanded", "true");
    cy.contains("POST /appointments");
    cy.contains("on_behalf");
  });

  it("sends the filters and returns to page 1 when one changes", () => {
    stubAdmin();
    cy.intercept({ method: "GET", pathname: "/api/audit-logs" }, (request) => {
      request.reply({ body: { entries: firstPage, page: Number(request.query.page), page_size: 20, total: 60 } });
    }).as("logs");
    cy.visit(`${web}/staff/audit`);
    cy.wait("@logs");

    cy.get("button[aria-label='Next page']").click();
    cy.wait("@logs").its("request.query.page").should("eq", "2");

    cy.get("#audit-role").select("Patient");
    cy.wait("@logs").its("request.query").should("include", { actor_type: "patient", page: "1" });
    cy.get("#audit-module").select("Queue Master");
    cy.wait("@logs").its("request.query").should("include", { module: "queue", actor_type: "patient" });
    cy.get("#audit-date").type("2030-02-10");
    cy.wait("@logs").its("request.query").should("include", { date: "2030-02-10" });
  });

  it("clears stale rows when a filtered load fails", () => {
    stubAdmin();
    cy.intercept({ method: "GET", pathname: "/api/audit-logs" }, (request) => {
      if (request.query.module) request.reply({ statusCode: 500, body: { error: "Unable to load audit logs" } });
      else request.reply({ body: { entries: firstPage, page: 1, page_size: 20, total: 4 } });
    });
    cy.visit(`${web}/staff/audit`);
    cy.contains("Dr. J. Smith");
    cy.get("#audit-module").select("Queue Master");
    cy.get("[role='alert']").should("contain", "Unable to load audit logs");
    cy.contains("Dr. J. Smith").should("not.exist");
  });

  it("shows the empty and error states", () => {
    stubAdmin();
    let fail = true;
    cy.intercept({ method: "GET", pathname: "/api/audit-logs" }, (request) => {
      if (fail) {
        fail = false;
        request.reply({ statusCode: 500, body: { error: "Unable to load audit logs" } });
      } else {
        request.reply({ body: { entries: [], page: 1, page_size: 20, total: 0 } });
      }
    });
    cy.visit(`${web}/staff/audit`);
    cy.get("[role='alert']").should("contain", "Unable to load audit logs");
    cy.contains("button", "Try again").click();
    cy.contains("No audit entries match these filters.");
    cy.contains("Showing 0 to 0 of 0 entries");
  });

  it("sends a patient session to the patient dashboard", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "p", role: "patient" } } });
    cy.intercept("GET", "/api/**", { body: {} });
    cy.visit(`${web}/staff/audit`);
    cy.location("pathname").should("eq", "/patient/dashboard");
  });

  it("stacks into cards on mobile", () => {
    cy.viewport(375, 800);
    stubAdmin();
    cy.intercept({ method: "GET", pathname: "/api/audit-logs" }, { body: { entries: firstPage, page: 1, page_size: 20, total: 4 } });
    cy.visit(`${web}/staff/audit`);
    cy.get("table").should("not.be.visible");
    cy.get("ul li").contains("Dr. J. Smith").should("be.visible");
  });
});
