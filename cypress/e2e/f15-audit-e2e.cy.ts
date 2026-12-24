import { adminEmail, adminPassword, signInAsAdmin, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
type Entry = {
  log_id: string;
  actor_type: string;
  actor_name: string | null;
  event: string;
  module: string | null;
  action: string;
  resource: string;
  details: Record<string, unknown> | null;
};

(adminEmail && adminPassword ? describe : describe.skip)("F-15 audit trail, end to end", () => {
  it("records an admin's real actions silently and shows them in the audit trail", () => {
    const doctor = `Dr Audit ${Date.now()}`;
    const renamed = `${doctor} renamed`;

    signInAsAdmin();

    // Two audited actions through the real Settings page; neither shows any audit UI.
    cy.visit(`${web}/staff/settings`);
    cy.contains("button", "+ Add doctor").click();
    cy.get("#doctor-name").type(doctor);
    cy.contains("dialog button", "Save").click();
    cy.contains('[role="status"]', `${doctor} added`).should("be.visible");
    cy.get(`button[aria-label="Rename ${doctor}"]`).click();
    cy.get("#doctor-name").clear().type(renamed);
    cy.contains("dialog button", "Save").click();
    cy.contains('[role="status"]', `renamed to ${renamed}`).should("be.visible");

    cy.intercept({ method: "GET", pathname: "/api/audit-logs" }).as("logs");
    cy.visit(`${web}/staff/audit`);
    cy.wait("@logs").its("response.statusCode").should("eq", 200);

    // Clinic Settings by admins: the rename, then the create, newest first.
    cy.get("#audit-role").select("Admin");
    cy.wait("@logs").its("request.query").should("include", { actor_type: "staff", page: "1" });
    cy.get("#audit-module").select("Clinic Settings");
    cy.wait("@logs").then(({ request, response }) => {
      expect(request.query).to.include({ actor_type: "staff", module: "clinic_settings" });
      const entries = (response!.body as { entries: Entry[] }).entries;
      const mine = entries.filter((entry) => String(entry.details?.name ?? "").startsWith(doctor));
      expect(mine.map((entry) => entry.event)).to.deep.equal(["doctor.update", "doctor.create"]);
      expect(mine.map((entry) => entry.details?.name)).to.deep.equal([renamed, doctor]);
      for (const entry of mine) {
        expect(entry).to.include({ actor_type: "staff", module: "clinic_settings" });
        expect(entry.actor_name).to.be.a("string").and.not.be.empty;
      }
      expect(mine[1].action).to.equal("POST");
      expect(mine[0].action).to.equal("PATCH");

      // The rows on screen match, and expanding one shows its request and details.
      const index = entries.indexOf(mine[0]);
      cy.get("table tbody > tr").not(".bg-slate-50").eq(index).as("row");
      cy.get("@row").should("contain", "Updated").and("contain", "Clinic Settings");
      cy.get("@row").find("button[aria-expanded]").click();
      cy.get("@row").next("tr").should("contain", `PATCH ${mine[0].resource}`).and("contain", renamed);
    });

    // Signing in was audited too.
    cy.get("#audit-module").select("Authentication");
    cy.wait("@logs").then(({ response }) => {
      const entries = (response!.body as { entries: Entry[] }).entries;
      expect(entries.some((entry) => entry.event === "auth.login" && entry.actor_type === "staff")).to.equal(true);
    });
    cy.contains("table tbody tr", "Login Success").should("contain", "Authentication");
  });
});
