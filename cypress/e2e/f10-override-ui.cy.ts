const page = "http://localhost:3000/staff/queue";
const doctorId = "70000000-0000-4000-8000-000000000001";

function ticket(id: number, status: string, extra: Record<string, unknown> = {}) {
  return {
    ticket_id: `80000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    appointment_id: `90000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    is_follow_up: false,
    queue_number: `B-${String(id).padStart(3, "0")}`,
    status,
    patient_name: `Patient ${id}`,
    service: "Scaling",
    doctor_name: "Dr Aminah",
    room_name: "Room 2",
    is_emergency_override: false,
    arrived_at: "2030-02-10T01:00:00.000Z",
    called_at: status === "waiting" ? null : "2030-02-10T01:30:00.000Z",
    completed_at: null,
    ...extra,
  };
}

function doctor(waiting: ReturnType<typeof ticket>[], inProgress: ReturnType<typeof ticket>[] = []) {
  return {
    doctor_id: doctorId,
    doctor_name: "Dr Aminah",
    current_ticket_id: inProgress[0]?.ticket_id ?? null,
    waiting,
    in_progress: inProgress,
    completed: [],
  };
}

const serving = ticket(11, "in_progress");
const waiting = [ticket(12, "waiting"), ticket(13, "waiting"), ticket(14, "waiting")];
const target = waiting[2];

function preview(ids: string[] = waiting.map((t) => t.ticket_id)) {
  return {
    ticket: {
      ticket_id: target.ticket_id,
      queue_number: "B-014",
      patient_name: "Patient 14",
      service: "Check",
      duration_minutes: 8,
      current_place: 3,
      new_place: 1,
    },
    displaced: [
      { ticket_id: waiting[0].ticket_id, queue_number: "B-012", patient_name: "Patient 12", current_place: 1, new_place: 2, pushed_to_slot: "B-013", delay_minutes: 8 },
      { ticket_id: waiting[1].ticket_id, queue_number: "B-013", patient_name: "Patient 13", current_place: 2, new_place: 3, pushed_to_slot: "B-014", delay_minutes: 8 },
    ],
    waiting_ticket_ids: ids,
  };
}

function stub(doctors: unknown[] = [doctor(waiting, [serving])]) {
  cy.intercept("GET", "/api/auth/me", { statusCode: 200, body: { user: { id: "1", role: "admin" } } });
  cy.intercept("GET", "/api/queue/master-view", { statusCode: 200, body: { queue_date: "2030-02-10", doctors } }).as("view");
  cy.intercept("GET", "/api/queue/emergency-override/preview*", { statusCode: 200, body: preview() }).as("preview");
}

function openAndChoose() {
  cy.visit(page);
  cy.contains("button", "Emergency override").click();
  cy.get('[data-cy="override-dialog"]').should("be.visible");
  cy.get('[data-cy="override-dialog"] select').select("B-014 · Patient 14");
  cy.wait("@preview").its("request.url").should("include", `ticket_id=${target.ticket_id}`);
}

describe("F-10 Emergency override", () => {
  it("previews the impact and moves the patient to the front with the reason given", () => {
    stub();
    const after = doctor(
      [ticket(14, "waiting", { is_emergency_override: true }), ticket(12, "waiting"), ticket(13, "waiting")],
      [serving],
    );
    cy.intercept("POST", "/api/queue/emergency-override", {
      statusCode: 200,
      body: { ticket_id: target.ticket_id, new_place: 1, doctor: after },
    }).as("override");

    openAndChoose();
    cy.get('[data-cy="override-dialog"]').within(() => {
      cy.contains("h2", "Emergency Queue Override").should("be.visible");
      cy.contains("WhatsApp").should("not.exist");
      cy.get('[data-cy="override-impact"]')
        .should("contain", "B-012 pushed to slot B-013 (+8 min)")
        .and("contain", "B-013 pushed to slot B-014 (+8 min)");
      cy.contains("button", "Confirm Emergency Override").should("be.disabled");
      cy.contains("button", "Medical Emergency").click().should("have.attr", "aria-pressed", "true");
      cy.get("textarea").should("have.value", "Medical Emergency").clear().type("Facial swelling, airway risk");
      cy.contains("button", "Confirm Emergency Override").click();
    });
    cy.wait("@override").its("request.body").should("deep.equal", {
      ticket_id: target.ticket_id,
      reason: "Facial swelling, airway risk",
      expected_waiting_ticket_ids: waiting.map((t) => t.ticket_id),
    });
    cy.get('[data-cy="override-dialog"]').should("not.exist");
    cy.contains('[role="status"]', "B-014 moved to the front of the queue.").should("be.visible");
    cy.contains("section", "Waiting").find('[data-cy="queue-ticket"]').first()
      .should("contain", "B-014").and("contain", "Emergency");
    cy.focused().should("contain", "Emergency override");
  });

  it("needs a patient and a non-blank reason before confirming", () => {
    stub();
    cy.visit(page);
    cy.contains("button", "Emergency override").click();
    cy.get('[data-cy="override-dialog"]').within(() => {
      cy.get("textarea").type("   ");
      cy.contains("button", "Confirm Emergency Override").should("be.disabled");
      cy.get("select").select("B-014 · Patient 14");
      cy.contains("button", "Confirm Emergency Override").should("be.disabled");
      cy.get("textarea").type("Doctor asked");
      cy.contains("button", "Confirm Emergency Override").should("be.enabled");
    });
  });

  it("lists only waiting patients who are not already emergencies", () => {
    stub([doctor([ticket(20, "waiting", { is_emergency_override: true }), ticket(21, "called"), ticket(22, "waiting")], [serving])]);
    cy.visit(page);
    cy.contains("button", "Emergency override").click();
    cy.get('[data-cy="override-dialog"] select option').then((options) => {
      expect([...options].map((option) => option.textContent)).to.deep.equal([
        "Choose patient from queue…",
        "B-021 · Patient 21",
        "B-022 · Patient 22",
      ]);
    });
  });

  it("disables the button when nobody can be overridden", () => {
    stub([doctor([ticket(30, "waiting", { is_emergency_override: true })], [serving])]);
    cy.visit(page);
    cy.contains("button", "Emergency override").should("be.disabled");
  });

  it("shows a fresh preview when the queue changed before confirming", () => {
    stub();
    const fresh = preview([...waiting.map((t) => t.ticket_id), "80000000-0000-4000-8000-000000000099"]);
    fresh.displaced.push({
      ticket_id: waiting[1].ticket_id, queue_number: "B-099", patient_name: "Late", current_place: 1, new_place: 2,
      pushed_to_slot: "B-012", delay_minutes: 8,
    });
    let calls = 0;
    cy.intercept("POST", "/api/queue/emergency-override", (request) => {
      calls += 1;
      if (calls === 1) {
        request.reply({ statusCode: 409, body: { error: "The queue changed since the preview", code: "stale", preview: fresh } });
      } else {
        request.reply({ statusCode: 200, body: { ticket_id: target.ticket_id, new_place: 1, doctor: doctor(waiting, [serving]) } });
      }
    }).as("override");

    openAndChoose();
    cy.get('[data-cy="override-dialog"]').within(() => {
      cy.contains("button", "Admin Priority").click();
      cy.contains("button", "Confirm Emergency Override").click();
    });
    cy.wait("@override");
    cy.get('[data-cy="override-dialog"]').within(() => {
      cy.contains('[role="status"]', "The queue changed. Check the new impact and confirm again.").should("be.visible");
      cy.get('[data-cy="override-impact"]').should("contain", "B-099 pushed to slot B-012");
      cy.contains("button", "Confirm Emergency Override").click();
    });
    cy.wait("@override").its("request.body.expected_waiting_ticket_ids").should("have.length", 4);
    cy.get('[data-cy="override-dialog"]').should("not.exist");
  });

  it("closes with the server's message when the patient can no longer be moved", () => {
    stub();
    cy.intercept("POST", "/api/queue/emergency-override", {
      statusCode: 409,
      body: { error: "Only a waiting patient can be moved to the front", code: "not_waiting" },
    });
    openAndChoose();
    cy.get('[data-cy="override-dialog"]').within(() => {
      cy.contains("button", "Doctor Referral").click();
      cy.contains("button", "Confirm Emergency Override").click();
    });
    cy.get('[data-cy="override-dialog"]').should("not.exist");
    cy.contains('[role="alert"]', "Only a waiting patient can be moved to the front").should("be.visible");
    cy.wait("@view");
  });

  it("cancels on Escape without sending anything", () => {
    stub();
    cy.intercept("POST", "/api/queue/emergency-override", cy.spy().as("post"));
    openAndChoose();
    // Cypress cannot press a real Escape; the native dialog turns one into a cancel event.
    cy.get('[data-cy="override-dialog"]').trigger("cancel");
    cy.get('[data-cy="override-dialog"]').should("not.exist");
    cy.get("@post").should("not.have.been.called");
  });

  it("fits a phone screen", () => {
    stub();
    cy.viewport(375, 740);
    openAndChoose();
    cy.get('[data-cy="override-dialog"]').then(($dialog) => {
      expect($dialog[0].getBoundingClientRect().width).to.be.at.most(375);
    });
    cy.contains("button", "Confirm Emergency Override").should("be.visible");
  });
});
