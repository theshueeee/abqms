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

/** Fills the walk-in form for this doctor, whichever other doctors earlier specs left behind. */
function fillWalkIn(doctorId: string) {
  cy.visit(`${web}/staff/walk-ins`);
  cy.get("#doctor option").should("have.length.greaterThan", 1);
  fillRequiredFields("Time Off E2E Patient");
  cy.get("#doctor").select(doctorId);
  cy.get("#id-number").type(uniqueIc());
}

function submit() {
  cy.intercept("POST", "/api/walkin/register").as("register");
  cy.contains("button", "Save & Add to Queue").click();
  return cy.wait("@register").its("response");
}

(adminEmail && adminPassword ? describe : describe.skip)("F-11 doctor time off, end to end", () => {
  it("refuses walk-ins while the doctor is away and accepts them after removal", () => {
    const doctor = `Dr Away ${Date.now()}`;
    // The test API runs at 11:00 clinic time on this date.
    cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);
    signInAsAdmin();

    cy.request("POST", `${web}/api/doctors`, { full_name: doctor }).then(({ body }) => {
      const doctorId: string = body.doctor.doctor_id;

      // Added through the Settings page, it marks the doctor on the walk-in form.
      cy.visit(`${web}/staff/settings/time-off`);
      cy.contains("button", "+ Add time off").click();
      cy.get("#time-off-doctor").select(doctorId);
      cy.get("#time-off-start-date").type("2030-02-10");
      cy.get("#time-off-end-date").type("2030-02-10");
      cy.get("#time-off-reason").type("Medical leave");
      cy.contains("dialog button", "Save").click();
      cy.contains('[role="status"]', `Time off added for ${doctor}`).should("be.visible");
      cy.contains("li", doctor).should("contain", "10 Feb 2030, all day");

      cy.visit(`${web}/staff/walk-ins`);
      cy.contains("#doctor option", `${doctor} (away)`).should("be.disabled");

      cy.visit(`${web}/staff/settings/time-off`);
      cy.contains("li", doctor).contains("button", "Remove").click();
      cy.contains("dialog button", "Remove").click();
      cy.contains('[role="status"]', `Time off removed for ${doctor}`).should("be.visible");

      // Added after the form was filled in, so the API is what refuses.
      fillWalkIn(doctorId);
      cy.request("POST", `${web}/api/timeblocks`, {
        doctor_id: doctorId,
        start_datetime: "2030-02-10T10:00:00+08:00",
        end_datetime: "2030-02-10T12:00:00+08:00",
        block_reason: "Academic duty",
      }).then(({ body: created }) => {
        submit().its("statusCode").should("eq", 409);
        cy.contains('[role="alert"]', `${doctor} is away at this time`).should("be.visible");
        cy.get("#full-name").should("have.value", "Time Off E2E Patient");
        cy.contains("#doctor option", `${doctor} (away)`).should("be.disabled");

        cy.request({
          method: "DELETE",
          url: `${web}/api/timeblocks/${created.timeblock.block_id}`,
          body: { confirm: true },
        });
      });

      fillWalkIn(doctorId);
      submit().its("statusCode").should("eq", 201);
      cy.contains("h2", "Walk-in registered").should("be.visible");

      // The doctor can still leave at once, with that patient waiting.
      cy.request("POST", `${web}/api/timeblocks`, {
        doctor_id: doctorId,
        start_datetime: "2030-02-10T11:00:00+08:00",
        end_datetime: "2030-02-10T12:00:00+08:00",
        block_reason: "Sudden leave",
      }).its("status").should("eq", 201);
    });
  });
});
