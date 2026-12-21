const page = "http://localhost:3000/staff/queue";
const doctorId = "70000000-0000-4000-8000-000000000001";

function ticket(id: number, status: string, extra: Record<string, unknown> = {}) {
  return {
    ticket_id: `80000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    queue_number: `A-${String(id).padStart(3, "0")}`,
    status,
    patient_name: `Patient ${id}`,
    service: "Scaling",
    doctor_name: "Dr Aminah",
    room_name: "Room 2",
    is_emergency_override: false,
    arrived_at: "2030-02-10T01:00:00.000Z",
    called_at: status === "waiting" ? null : "2030-02-10T01:30:00.000Z",
    completed_at: status === "completed" ? "2030-02-10T01:50:00.000Z" : null,
    ...extra,
  };
}

function doctor(groups: { waiting?: unknown[]; in_progress?: ReturnType<typeof ticket>[]; completed?: unknown[] }) {
  return {
    doctor_id: doctorId,
    doctor_name: "Dr Aminah",
    current_ticket_id: groups.in_progress?.[0]?.ticket_id ?? null,
    waiting: groups.waiting ?? [],
    in_progress: groups.in_progress ?? [],
    completed: groups.completed ?? [],
  };
}

const busyDoctor = doctor({
  waiting: [ticket(3, "waiting"), ticket(4, "called", { is_emergency_override: true })],
  in_progress: [ticket(2, "in_progress")],
  completed: [ticket(1, "completed")],
});

function stubAdmin() {
  cy.intercept("GET", "/api/auth/me", { statusCode: 200, body: { user: { id: "1", role: "admin" } } });
}

function stubView(doctors: unknown[]) {
  cy.intercept("GET", "/api/queue/master-view", { statusCode: 200, body: { queue_date: "2030-02-10", doctors } }).as("view");
}

describe("F-09 Master View", () => {
  it("groups today's tickets with patient, service, room and doctor", () => {
    stubAdmin();
    stubView([busyDoctor]);
    cy.visit(page);
    cy.contains("h1", "Queue").should("be.visible");
    cy.contains("Sunday, 10 February 2030").should("be.visible");
    cy.get('[data-cy="now-serving"]').should("have.text", "A-002");
    cy.contains("section", "Waiting").within(() => {
      cy.get('[data-cy="queue-ticket"]').should("have.length", 2);
      cy.contains("A-003").should("be.visible");
      cy.contains("Emergency").should("be.visible");
      cy.contains("Called").should("be.visible");
    });
    cy.contains("section", "In progress").should("contain", "Patient 2").and("contain", "Scaling · Room 2 · Dr Aminah");
    cy.contains("section", "Completed").should("contain", "A-001");
    cy.contains("a", "Queue").should("have.attr", "aria-current", "page");
  });

  it("calls next with the ticket on screen and shows the new state at once", () => {
    stubAdmin();
    stubView([busyDoctor]);
    const after = doctor({
      waiting: [ticket(4, "called")],
      in_progress: [ticket(3, "in_progress")],
      completed: [ticket(2, "completed"), ticket(1, "completed")],
    });
    cy.intercept("POST", "/api/queue/call-next", {
      statusCode: 200,
      body: { advanced: true, completed_ticket_id: ticket(2, "x").ticket_id, called_ticket_id: ticket(3, "x").ticket_id, doctor: after },
    }).as("call");
    cy.visit(page);
    cy.contains("button", "Finish A-002 and call A-003").click();
    cy.wait("@call").its("request.body").should("deep.equal", {
      doctor_id: doctorId,
      expected_current_ticket_id: ticket(2, "x").ticket_id,
    });
    cy.contains('[role="status"]', "Now serving A-003.").should("be.visible");
    cy.get('[data-cy="now-serving"]').should("have.text", "A-003");
    cy.contains("section", "Completed").find('[data-cy="queue-ticket"]').should("have.length", 2);
  });

  it("disables the button while the call is in flight", () => {
    stubAdmin();
    stubView([busyDoctor]);
    cy.intercept("POST", "/api/queue/call-next", (request) => {
      request.reply({ delay: 800, statusCode: 200, body: { advanced: true, doctor: busyDoctor } });
    }).as("call");
    cy.visit(page);
    cy.contains("button", "Finish A-002").click();
    cy.contains("button", "Calling…").should("be.disabled");
    cy.wait("@call");
    cy.get("@call.all").should("have.length", 1);
  });

  it("explains a press that lost the race and refreshes", () => {
    stubAdmin();
    stubView([busyDoctor]);
    const moved = doctor({ waiting: [ticket(4, "called")], in_progress: [ticket(3, "in_progress")] });
    cy.intercept("POST", "/api/queue/call-next", {
      statusCode: 409,
      body: { error: "Queue already advanced", doctor: moved },
    });
    cy.visit(page);
    cy.contains("button", "Finish A-002").click();
    cy.contains('[role="status"]', "already moved on").should("be.visible");
    cy.get('[data-cy="now-serving"]').should("have.text", "A-003");
  });

  it("starts the first patient, and has nothing to call on an empty queue", () => {
    stubAdmin();
    stubView([doctor({ waiting: [ticket(1, "waiting")] })]);
    cy.intercept("POST", "/api/queue/call-next", {
      statusCode: 200,
      body: { advanced: false, doctor: doctor({ waiting: [ticket(1, "waiting")] }) },
    }).as("call");
    cy.visit(page);
    cy.get('[data-cy="now-serving"]').should("have.text", "No one");
    cy.contains("button", "Call A-001").click();
    cy.wait("@call").its("request.body").its("expected_current_ticket_id").should("be.null");
    cy.contains('[role="status"]', "No one is waiting.").should("be.visible");

    stubView([doctor({})]);
    cy.visit(page);
    cy.contains("button", "Call next").should("be.disabled");
    cy.contains("No one waiting.").should("be.visible");
    cy.contains("No finished visits yet today.").should("be.visible");
  });

  it("filters by doctor when there are several", () => {
    stubAdmin();
    stubView([busyDoctor, { ...doctor({}), doctor_id: "70000000-0000-4000-8000-000000000002", doctor_name: "Dr Bala" }]);
    cy.visit(page);
    cy.get('[data-cy="doctor-queue"]').should("have.length", 2);
    cy.get("select").select("Dr Bala");
    cy.get('[data-cy="doctor-queue"]').should("have.length", 1).and("contain", "Dr Bala");
  });

  it("shows an error with a retry, and a warning when a later refresh fails", () => {
    stubAdmin();
    cy.intercept("GET", "/api/queue/master-view", { statusCode: 500, body: { error: "Unable to load the queue" } });
    cy.visit(page);
    cy.contains('[role="alert"]', "Unable to load the queue").should("be.visible");
    stubView([busyDoctor]);
    cy.contains("button", "Try again").click();
    cy.get('[data-cy="now-serving"]').should("have.text", "A-002");

    cy.intercept("GET", "/api/queue/master-view", { statusCode: 500, body: { error: "down" } });
    cy.contains("Could not refresh the queue", { timeout: 8000 }).should("be.visible");
    cy.get('[data-cy="now-serving"]').should("have.text", "A-002");
  });

  it("sends a patient back to their dashboard", () => {
    cy.intercept("GET", "/api/auth/me", { statusCode: 200, body: { user: { id: "1" } } });
    cy.intercept("GET", "/patient/dashboard", { statusCode: 200, body: "<html><body>Dashboard</body></html>" });
    cy.visit(page);
    cy.location("pathname").should("eq", "/patient/dashboard");
  });

  it("stacks the columns on a phone", () => {
    cy.viewport(390, 844);
    stubAdmin();
    stubView([busyDoctor]);
    cy.visit(page);
    cy.contains("button", "Finish A-002").should("be.visible");
    cy.contains("section", "Waiting").then(($waiting) => {
      cy.contains("section", "In progress").then(($progress) => {
        expect($progress[0].getBoundingClientRect().top).to.be.greaterThan($waiting[0].getBoundingClientRect().bottom - 1);
      });
    });
    cy.document().then((document) => {
      expect(document.documentElement.scrollWidth).to.be.at.most(390);
    });
  });
});
