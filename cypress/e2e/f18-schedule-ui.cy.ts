// The API is mocked here; f18-schedule-e2e.cy.ts covers the real one.
const web = "http://localhost:3000";
const page = `${web}/staff/schedule`;

// 13:10 on 10 February 2030 in clinic time: 12:00 to 13:00 have started, 13:30 onwards are open.
const now = Date.UTC(2030, 1, 10, 5, 10);
const DAY = "2030-02-10";
const at = (hhmm: string, date = DAY) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();

const aminahId = "20000000-0000-4000-8000-000000000002";
const limId = "20000000-0000-4000-8000-000000000001";
const serviceId = "10000000-0000-4000-8000-000000000001";
const longServiceId = "10000000-0000-4000-8000-000000000009";
const patient = { patient_id: "30000000-0000-4000-8000-000000000001", full_name: "Alina Rahman", email: "alina@example.com", phone_number: "0177001234" };

const confirmedCard = {
  appointment_id: "50000000-0000-4000-8000-000000000001",
  scheduled_datetime: at("15:00"),
  end_datetime: at("16:00"),
  status: "confirmed",
  appointment_type: { appointment_type_id: serviceId, appointment_type: "Scaling & Polishing" },
  patient,
};
const meeting = {
  block_id: "40000000-0000-4000-8000-000000000001",
  start_datetime: at("14:00"),
  end_datetime: at("15:00"),
  block_reason: "Dept Meeting",
  notes: "Monthly review",
};

function schedule(date = DAY, overrides: { doctors?: unknown[] } = {}) {
  const today = date === DAY;
  return {
    date,
    window: { start: at("12:00", date), end: at("17:00", date) },
    doctors: overrides.doctors ?? [
      { doctor_id: aminahId, full_name: "Dr Aminah", status: today ? "away" : null, appointments: [], blocks: [meeting] },
      {
        doctor_id: limId,
        full_name: "Dr Lim",
        status: today ? "available" : null,
        appointments: [{ ...confirmedCard, scheduled_datetime: at("15:00", date), end_datetime: at("16:00", date) }],
        blocks: [],
      },
    ],
  };
}

function stubPage(body: (date: string) => unknown = (date) => schedule(date)) {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role: "admin" } } });
  cy.intercept("GET", "/api/appointment-types", {
    body: {
      appointment_types: [
        { appointment_type_id: longServiceId, appointment_type: "Root Canal", default_duration_minutes: 90, is_active: true },
        { appointment_type_id: serviceId, appointment_type: "General Checkup", default_duration_minutes: 30, is_active: true },
      ],
    },
  });
  cy.intercept({ method: "GET", pathname: "/api/appointments/schedule" }, (request) => {
    request.reply({ body: body(String(request.query.date)) });
  }).as("schedule");
}

/** Open slots for the chosen service: Root Canal (90 min) no longer fits at 14:30. */
function stubAvailability() {
  cy.intercept({ method: "GET", pathname: "/api/appointments/availability" }, (request) => {
    const long = request.query.appointment_type_id === longServiceId;
    const times = long ? ["13:30", "16:00"] : ["13:30", "14:00", "14:30", "16:00", "16:30"];
    request.reply({ body: { slots: times.map((time) => ({ scheduled_datetime: at(time) })), appointment_type: {}, doctor: {} } });
  }).as("availability");
}

function stubSearch() {
  cy.intercept({ method: "GET", pathname: "/api/patients/search" }, {
    body: {
      patients: [
        { ...patient, date_of_birth: "1990-01-01", account_status: "active", id_type: "MyKad", id_last4: "5678" },
        { patient_id: "30000000-0000-4000-8000-000000000002", full_name: "Ali Suspended", email: "ali@example.com", phone_number: "0170000000", date_of_birth: "1990-01-01", account_status: "suspended", id_type: null, id_last4: null },
      ],
    },
  }).as("search");
}

const slot = (doctor: string, time: string) => `button[aria-label="Book or block ${doctor}, ${time}"]:visible`;

function openPanelFrom(doctor: string, time: string) {
  cy.get(slot(doctor, time)).click();
  cy.contains('[role="menuitem"]', "Book appointment").click();
  cy.get('[data-cy="booking-panel"]').should("be.visible");
}

function choosePatient() {
  cy.get("#booking-patient").type("al");
  cy.wait("@search").its("request.query.q").should("eq", "al");
  cy.contains('[data-cy="patient-option"]', "Alina Rahman").click();
  cy.get('[data-cy="selected-patient"]').should("contain", "Alina Rahman");
}

describe("F-18 staff schedule", () => {
  beforeEach(() => {
    cy.clock(now, ["Date"]);
  });

  it("shows today's grid: rows, cards and blocks across their slots, and who is away", () => {
    stubPage();
    cy.visit(page);
    cy.wait("@schedule").its("request.query.date").should("eq", DAY);
    cy.contains("h1", "Afternoon Schedule").should("be.visible");
    cy.get('[data-cy="schedule-date"]').should("have.text", "Today, 10 Feb");
    cy.contains("a", "Schedule").should("have.attr", "aria-current", "page");
    cy.contains("a", "Morning Queue View").should("have.attr", "href", "/staff/queue");
    cy.get("thead th").should("have.length", 11).eq(1).should("have.text", "12:00 PM");
    cy.get("thead th").last().should("have.text", "4:30 PM");

    cy.get('[data-cy="schedule-row"]').should("have.length", 2);
    cy.get(`[data-cy="schedule-row"][data-doctor-id="${aminahId}"]`).within(() => {
      cy.get('[data-cy="doctor-status"]').should("have.text", "Away");
      cy.get('[data-cy="block-bar"]').should("have.text", "Dept Meeting")
        .closest("td").should("have.attr", "colspan", "2").and("have.attr", "data-column", "4");
    });
    cy.get(`[data-cy="schedule-row"][data-doctor-id="${limId}"]`).within(() => {
      cy.get('[data-cy="doctor-status"]').should("have.text", "Available");
      cy.get('[data-cy="appointment-card"]').should("contain", "Confirmed").and("contain", "Alina Rahman")
        .and("contain", "Scaling & Polishing").and("contain", "3:00 PM – 4:00 PM")
        .closest("td").should("have.attr", "colspan", "2").and("have.attr", "data-column", "6");
    });
    // Slots that have started cannot be booked; later empty ones can, but not under a block.
    cy.get(slot("Dr Lim", "1:00 PM")).should("not.exist");
    cy.get(slot("Dr Lim", "1:30 PM")).should("exist");
    cy.get(slot("Dr Aminah", "2:00 PM")).should("not.exist");
  });

  it("sends a patient to the patient portal before any schedule loads", () => {
    let scheduleCalls = 0;
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "9", role: "patient" } } });
    cy.intercept({ method: "GET", pathname: "/api/appointments/schedule" }, () => { scheduleCalls += 1; });
    cy.visit(page);
    cy.location("pathname").should("eq", "/patient/dashboard");
    cy.then(() => expect(scheduleCalls).to.eq(0));
  });

  it("reloads the grid when the window regains focus", () => {
    stubPage();
    cy.visit(page);
    cy.wait("@schedule");
    cy.window().then((window) => window.dispatchEvent(new Event("focus")));
    cy.wait("@schedule").its("request.query.date").should("eq", DAY);
  });

  it("shows a loading state, then an error with Try again that recovers", () => {
    let calls = 0;
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role: "admin" } } });
    cy.intercept({ method: "GET", pathname: "/api/appointments/schedule" }, (request) => {
      calls += 1;
      if (calls === 1) request.reply({ statusCode: 500, body: { error: "boom" }, delay: 300 });
      else request.reply({ body: schedule() });
    });
    cy.visit(page);
    cy.get('[data-cy="schedule-loading"]').should("be.visible");
    cy.contains('[role="alert"]', "Unable to load the schedule").within(() => cy.contains("button", "Try again").click());
    cy.get('[data-cy="schedule-row"]').should("have.length", 2);
    cy.contains('[role="alert"]', "Unable to load the schedule").should("not.exist");
  });

  it("says when there are no doctors yet", () => {
    stubPage((date) => schedule(date, { doctors: [] }));
    cy.visit(page);
    cy.contains("No doctors yet").find("a").should("have.attr", "href", "/staff/settings");
  });

  it("moves between days in the URL, and a past day is read only but still opens details", () => {
    stubPage();
    cy.visit(page);
    cy.wait("@schedule");
    cy.get('button[aria-label="Previous day"]').click();
    cy.location("search").should("eq", "?date=2030-02-09");
    cy.wait("@schedule").its("request.query.date").should("eq", "2030-02-09");
    cy.get('[data-cy="schedule-date"]').should("have.text", "Sat, 9 Feb 2030");
    cy.get('[data-cy="open-slot"]').should("not.exist");
    cy.get('[data-cy="doctor-status"]').should("not.exist");
    cy.get('[data-cy="appointment-card"]').click();
    cy.get('[data-cy="appointment-details"]').should("contain", "alina@example.com").and("contain", "0177001234")
      .and("contain", "Confirmed").and("contain", "Dr Lim");
    cy.contains("dialog button", "Close").click();
    cy.contains("button", "Today").click();
    cy.location("search").should("eq", `?date=${DAY}`);
  });

  it("books a patient from a cell, refusing a suspended one", () => {
    stubPage();
    stubAvailability();
    stubSearch();
    cy.intercept("POST", "/api/appointments", { statusCode: 201, body: { appointment: {} } }).as("book");
    cy.visit(page);
    openPanelFrom("Dr Lim", "2:30 PM");
    cy.focused().should("have.id", "booking-patient");
    cy.get("#booking-doctor").should("have.value", limId);
    cy.get("#booking-service").should("have.value", serviceId);
    cy.get("#booking-time").should("have.value", "14:30");
    cy.contains("button", "Confirm Booking").should("be.disabled");

    cy.get("#booking-patient").type("al");
    cy.contains('[data-cy="patient-option"]', "Ali Suspended").should("have.attr", "aria-disabled", "true")
      .and("contain", "Suspended").click();
    cy.get('[data-cy="selected-patient"]').should("not.exist");
    cy.contains('[data-cy="patient-option"]', "Alina Rahman").should("contain", "MyKad …5678").click();
    cy.get('[data-cy="selected-slot"]').should("contain", "2:30 PM").and("contain", "Dr Lim");

    cy.contains("button", "Confirm Booking").should("be.enabled").click();
    cy.wait("@book").its("request.body").should("deep.equal", {
      patient_id: patient.patient_id,
      doctor_id: limId,
      appointment_type_id: serviceId,
      scheduled_datetime: at("14:30"),
    });
    cy.get('[data-cy="booking-panel"]').should("not.exist");
    cy.contains('[role="status"]', "Booked Alina Rahman with Dr Lim at 2:30 PM").should("be.visible");
  });

  it("explains a service that no longer fits and keeps Confirm disabled", () => {
    stubPage();
    stubAvailability();
    stubSearch();
    cy.visit(page);
    openPanelFrom("Dr Lim", "2:30 PM");
    choosePatient();
    cy.contains("button", "Confirm Booking").should("be.enabled");
    cy.get("#booking-service").select(longServiceId);
    cy.get('[data-cy="service-clash"]').should("contain", "This service needs 90 minutes");
    cy.contains("button", "Confirm Booking").should("be.disabled");
  });

  it("keeps the patient and service after a 409 and refreshes the grid", () => {
    stubPage();
    stubAvailability();
    stubSearch();
    cy.intercept("POST", "/api/appointments", { statusCode: 409, body: { error: "Time slot is already taken" } }).as("book");
    cy.visit(page);
    cy.wait("@schedule");
    cy.contains("button", "Book Appointment").click();
    choosePatient();
    cy.get("#booking-doctor").select(limId);
    cy.wait("@availability");
    cy.get("#booking-time").select("13:30");
    cy.contains("button", "Confirm Booking").click();
    cy.wait("@book");
    cy.get('[data-cy="booking-panel"]').within(() => {
      cy.contains('[role="alert"]', "Time slot is already taken").should("be.visible");
      cy.get('[data-cy="selected-patient"]').should("contain", "Alina Rahman");
      cy.get("#booking-service").should("have.value", serviceId);
    });
    cy.wait("@schedule");
    cy.wait("@availability");
  });

  it("blocks time from a cell with the time-off dialog filled in", () => {
    stubPage();
    cy.intercept("POST", "/api/timeblocks", { statusCode: 201, body: { timeblock: {} } }).as("block");
    cy.visit(page);
    cy.get(slot("Dr Lim", "2:30 PM")).click();
    cy.contains('[role="menuitem"]', "Block time").click();
    cy.contains("dialog h2", "Add time off").should("be.visible");
    cy.get("#time-off-doctor").should("have.value", limId);
    cy.get("#time-off-start-date").should("have.value", DAY);
    cy.get("#time-off-end-date").should("have.value", DAY);
    cy.get("#time-off-all-day").should("not.be.checked");
    cy.get("#time-off-start-time").should("have.value", "14:30");
    cy.get("#time-off-end-time").should("have.value", "15:00");
    cy.get("#time-off-reason").type("Training");
    cy.contains("dialog button", "Save").click();
    cy.wait("@block").its("request.body").should("deep.equal", {
      doctor_id: limId,
      start_datetime: "2030-02-10T14:30:00+08:00",
      end_datetime: "2030-02-10T15:00:00+08:00",
      block_reason: "Training",
    });
    cy.contains('[role="status"]', "Time off added for Dr Lim").should("be.visible");
  });

  it("closes the cell menu with Escape", () => {
    stubPage();
    cy.visit(page);
    cy.get(slot("Dr Lim", "2:30 PM")).click();
    cy.get('[role="menu"]').should("be.visible");
    cy.focused().should("have.attr", "role", "menuitem").type("{esc}");
    cy.get('[role="menu"]').should("not.exist");
    cy.focused().should("have.attr", "aria-label", "Book or block Dr Lim, 2:30 PM");
  });

  it("opens a block's details and removes it after confirmation", () => {
    stubPage();
    cy.intercept("DELETE", `/api/timeblocks/${meeting.block_id}`, { statusCode: 204 }).as("remove");
    cy.visit(page);
    cy.get('[data-cy="block-bar"]').click();
    cy.get('[data-cy="block-details"]').should("contain", "Dr Aminah").and("contain", "Dept Meeting")
      .and("contain", "Monthly review").and("contain", "2:00 PM to 3:00 PM");
    cy.contains("dialog button", "Remove").click();
    cy.contains("dialog", "These times become bookable again").within(() => cy.contains("button", "Remove").click());
    cy.wait("@remove").its("request.body").should("deep.equal", { confirm: true });
    cy.contains('[role="status"]', "Time off removed for Dr Aminah").should("be.visible");
  });

  it("shows one doctor at a time on a phone without horizontal scrolling", () => {
    cy.viewport(390, 844);
    stubPage();
    stubAvailability();
    cy.visit(page);
    cy.get("#schedule-doctor").should("be.visible").and("have.value", aminahId);
    cy.get("table").should("not.exist");
    cy.get('[data-cy="mobile-slot"]:visible').should("have.length.greaterThan", 0);
    cy.get('[data-cy="block-bar"]:visible').should("have.text", "Dept Meeting");
    cy.get("#schedule-doctor").select(limId);
    cy.get('[data-cy="appointment-card"]:visible').should("contain", "Alina Rahman");
    cy.document().then((document) => {
      expect(document.documentElement.scrollWidth).to.be.at.most(document.documentElement.clientWidth);
    });
    openPanelFrom("Dr Lim", "1:30 PM");
    // A full-screen sheet on a phone.
    cy.get('[data-cy="booking-panel"]').should(($panel) => {
      const viewport = $panel[0].ownerDocument.documentElement.clientWidth;
      expect($panel[0].getBoundingClientRect().width).to.be.closeTo(viewport, 1);
    });
  });
});

describe("F-18 schedule polling (FR-SCHED-09)", () => {
  function setHidden(hidden: boolean) {
    cy.document().then((document) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    });
  }

  it("polls every 30 seconds while the tab is visible, and not while it is hidden", () => {
    cy.clock(now, ["Date", "setTimeout", "clearTimeout"]);
    // Each answer names itself. The page sets its next timer as it shows an answer, so the clock may move only
    // once that answer is on screen.
    let answers = 0;
    stubPage(() => schedule(DAY, { doctors: [{ doctor_id: limId, full_name: `Dr Load ${(answers += 1)}`, status: "available", appointments: [confirmedCard], blocks: [] }] }));
    const shows = (load: number) => cy.contains(`Dr Load ${load}`).should("exist");
    cy.visit(page);
    cy.wait("@schedule").its("request.query.date").should("eq", DAY);
    shows(1);

    // Nothing before the 30 seconds are up, then exactly one reload.
    cy.tick(29_999);
    cy.get("@schedule.all").should("have.length", 1);
    cy.tick(1);
    cy.wait("@schedule");
    shows(2);
    cy.get("@schedule.all").should("have.length", 2);
    cy.tick(30_000);
    cy.wait("@schedule");
    shows(3);
    cy.get("@schedule.all").should("have.length", 3);

    // A hidden tab stops polling; showing it again reloads at once and resumes.
    setHidden(true);
    cy.tick(90_000);
    cy.get("@schedule.all").should("have.length", 3);
    setHidden(false);
    cy.wait("@schedule");
    shows(4);
    cy.get("@schedule.all").should("have.length", 4);
    cy.tick(30_000);
    cy.wait("@schedule");
    shows(5);
    cy.get("@schedule.all").should("have.length", 5);
  });
});
