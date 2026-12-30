// F-20 part 2: the AI summary card and the agreement line. The API is mocked here.
export {};

const web = "http://localhost:3000";
const id = "50000000-0000-4000-8000-000000000021";
const other = "50000000-0000-4000-8000-000000000022";
const summary = {
  summary_id: "60000000-0000-4000-8000-000000000001",
  summary: "Three visits were missed in <b>two weeks</b>.",
  suggested_action: "flag",
  created_at: "2030-10-12T02:00:00.000Z",
};

const signals = { late_cancellations: 1, no_shows: 3, reschedules: 0, strongest: "no_shows", window_days: 90 };
const patient = (patientId: string, name: string, status = "active") => ({
  patient_id: patientId, full_name: name, ic_number: null, phone_number: "012-345 6789", email: "p@example.com", account_status: status,
});
const row = (person: ReturnType<typeof patient>) => ({ patient: person, review_status: person.account_status, signals, concern: "high", last_action: null });
const aiman = patient(id, "Aiman Hakim");
const bella = patient(other, "Bella Tan", "flagged");

function mock(ai: object | undefined = { enabled: true, decided: 0, followed: 0 }, saved: object | null = null) {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "staff", role: "admin" } } });
  cy.intercept("GET", "/api/accounts/review*", {
    body: { items: [row(aiman), row(bella)], counts: { all: 1, suggested: 1, flagged: 1, suspended: 0, warned: 0 }, page: 1, page_size: 10, total: 2, ai },
  }).as("review");
  for (const person of [aiman, bella]) {
    cy.intercept("GET", `/api/accounts/${person.patient_id}/timeline`, {
      body: {
        patient: person, review_status: person.account_status, signals, concern: "high", suggested: person === aiman,
        ai_summary: person === aiman ? saved : null, events: [],
      },
    }).as(person === aiman ? "timeline" : "otherTimeline");
  }
}

function open(name = "Aiman Hakim") {
  cy.contains("tr", name).click();
  cy.contains('[role="dialog"] h3', name);
}

const card = () => cy.get('section[aria-label="AI summary"]');

describe("F-20 AI summary", () => {
  it("summarises only on request, as plain text beside the real counts", () => {
    mock();
    let calls = 0;
    cy.intercept("POST", `/api/accounts/${id}/ai-summary`, (request) => {
      calls += 1;
      request.reply({ delay: 400, body: { ai_summary: summary } });
    }).as("ai");
    cy.visit(`${web}/staff/compliance`);
    open();
    card().contains("button", "Summarise with AI").then(() => expect(calls).to.equal(0));
    cy.get("#mediation-notes").type("Half-written note");
    card().contains("button", "Summarise with AI").click();
    card().contains("button", "Summarising...").should("be.disabled");
    cy.contains("button", "Flag account").should("be.enabled");
    cy.wait("@ai");
    card().should("contain", "Three visits were missed in <b>two weeks</b>.").and("contain", "Suggested action: Flag account")
      .and("contain", "AI-generated. Check the timeline before deciding.").find("button").should("not.exist");
    cy.get('[role="dialog"]').should("contain", "High concern").and("contain", "3 no-shows, 1 late cancellation in 90 days");
    // FR-AIR-08: nothing is pressed, preselected or prefilled.
    cy.get("#mediation-notes").should("have.value", "Half-written note");
    cy.get('[role="alertdialog"]').should("not.exist");
  });

  it("shows a saved summary, and sends its id with the action", () => {
    mock(undefined, summary);
    cy.visit(`${web}/staff/compliance`);
    open();
    card().should("contain", "Three visits were missed");
    cy.intercept("PATCH", `/api/accounts/${id}/dismiss-suggestion`, { body: { action: "suggestion_dismissed" } }).as("dismiss");
    cy.contains("button", "Dismiss").click();
    cy.wait("@dismiss").its("request.body").should("deep.equal", { expected_status: "active", summary_id: summary.summary_id });
  });

  it("explains a failure, offers Try again and keeps the review working", () => {
    mock();
    cy.intercept("POST", `/api/accounts/${id}/ai-summary`, { statusCode: 429, body: { error: "The AI service has reached its limit. Try again later." } }).as("limit");
    cy.visit(`${web}/staff/compliance`);
    open();
    card().contains("button", "Summarise with AI").click();
    cy.wait("@limit");
    card().contains('[role="alert"]', "The AI service has reached its limit.");
    cy.contains("button", "Flag account").should("be.enabled");
    cy.contains("button", "Dismiss").should("be.enabled");
    cy.intercept("POST", `/api/accounts/${id}/ai-summary`, { body: { ai_summary: summary } });
    card().contains("button", "Try again").click();
    card().should("contain", "Three visits were missed").find('[role="alert"]').should("not.exist");
  });

  it("drops an answer for a patient who is no longer open", () => {
    mock();
    cy.intercept("POST", `/api/accounts/${id}/ai-summary`, { delay: 1500, body: { ai_summary: summary } }).as("late");
    cy.visit(`${web}/staff/compliance`);
    open();
    card().contains("button", "Summarise with AI").click();
    open("Bella Tan");
    card().contains("button", "Summarise with AI").should("be.enabled");
    cy.wait("@late");
    card().should("not.contain", "Three visits were missed").contains("button", "Summarise with AI");
  });

  it("hides the button when the service is not set up", () => {
    mock({ enabled: false, decided: 0, followed: 0 });
    cy.visit(`${web}/staff/compliance`);
    open();
    cy.contains("button", "Flag account");
    card().should("not.exist");
    cy.contains("AI suggestions").should("not.exist");
  });

  it("shows how often admins agreed", () => {
    mock();
    cy.visit(`${web}/staff/compliance`);
    cy.contains("No AI suggestions reviewed yet");
    mock({ enabled: true, decided: 17, followed: 14 });
    cy.visit(`${web}/staff/compliance`);
    cy.contains("Admins followed 14 of 17 AI suggestions (82%)");
  });

  it("fits a 390px screen", () => {
    cy.viewport(390, 844);
    mock(undefined, { ...summary, summary: "Missed".repeat(100) });
    cy.visit(`${web}/staff/compliance`);
    cy.contains("ul li button", "Aiman Hakim").click();
    card().should("be.visible");
    cy.window().then((win) => {
      expect(win.document.documentElement.scrollWidth).to.be.at.most(win.innerWidth);
      const box = win.document.querySelector('[role="dialog"] .overflow-y-auto')!;
      expect(box.scrollWidth).to.be.at.most(box.clientWidth);
    });
  });
});
