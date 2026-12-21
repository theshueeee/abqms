// The API is mocked here; f16-followup-e2e.cy.ts covers the real one.
const web = "http://localhost:3000";

// 13:10 on 10 February 2030 in clinic time.
const now = Date.UTC(2030, 1, 10, 5, 10);
const DAY = "2030-02-10";
const TOMORROW = "2030-02-11";
const at = (hhmm: string, date = DAY) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();

const limId = "20000000-0000-4000-8000-000000000001";
const aminahId = "20000000-0000-4000-8000-000000000002";
const serviceId = "10000000-0000-4000-8000-000000000001";
const patient = { patient_id: "30000000-0000-4000-8000-000000000001", full_name: "Alina Rahman", email: "alina@example.com", phone_number: "0177001234" };
const completedId = "50000000-0000-4000-8000-000000000001";
const followUpId = "50000000-0000-4000-8000-000000000002";

function card(id: string, start: string, end: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    appointment_id: id,
    scheduled_datetime: at(start),
    end_datetime: at(end),
    status,
    is_follow_up: false,
    parent: null,
    appointment_type: { appointment_type_id: serviceId, appointment_type: "General Checkup" },
    patient,
    ...extra,
  };
}

function stubAdmin() {
  cy.intercept("GET", "/api/auth/me", { body: { user: { id: "1", role: "admin" } } });
  cy.intercept("GET", "/api/appointment-types", {
    body: { appointment_types: [{ appointment_type_id: serviceId, appointment_type: "General Checkup", default_duration_minutes: 30, is_active: true }] },
  });
  cy.intercept({ method: "GET", pathname: "/api/appointments/availability" }, (request) => {
    const date = String(request.query.date);
    request.reply({ body: { slots: ["13:30", "14:30"].map((time) => ({ scheduled_datetime: at(time, date) })), appointment_type: {}, doctor: {} } });
  }).as("availability");
}

function stubSchedule() {
  cy.intercept({ method: "GET", pathname: "/api/appointments/schedule" }, (request) => {
    request.reply({
      body: {
        date: String(request.query.date),
        window: { start: at("12:00"), end: at("17:00") },
        doctors: [{
          doctor_id: limId,
          full_name: "Dr Lim",
          status: "available",
          appointments: [
            card(completedId, "12:00", "12:30", "completed"),
            card(followUpId, "15:00", "15:30", "confirmed", {
              is_follow_up: true,
              parent: { appointment_id: "50000000-0000-4000-8000-000000000009", scheduled_datetime: at("15:00", "2030-01-20") },
            }),
          ],
          blocks: [],
        }],
      },
    });
  }).as("schedule");
}

describe("F-16 follow-up booking", () => {
  beforeEach(() => {
    cy.clock(now, ["Date"]);
  });

  it("books a follow-up from a completed visit on the schedule, with the patient fixed", () => {
    stubAdmin();
    stubSchedule();
    cy.intercept("POST", `/api/appointments/${completedId}/follow-up`, { statusCode: 201, body: { appointment: {} } }).as("followUp");
    cy.visit(`${web}/staff/schedule`);
    cy.contains('[data-cy="appointment-card"]', "Completed").click();
    cy.contains("dialog button", "Book follow-up").click();

    cy.get('[data-cy="booking-panel"]').should("have.attr", "aria-label", "Book follow-up").within(() => {
      cy.contains("h2", "Book Follow-up");
      cy.get("#booking-patient").should("not.exist");
      cy.get('[data-cy="follow-up-patient"]').should("contain", "Alina Rahman")
        .and("contain", "Follow-up to the 10 Feb, 12:00 PM visit with Dr Lim");
      cy.get("#booking-doctor").should("have.value", limId);
      cy.get("#booking-date").should("have.value", TOMORROW);
    });
    cy.wait("@availability").its("request.query.date").should("eq", TOMORROW);
    cy.get("#booking-time").select("14:30");
    cy.contains("button", "Confirm Booking").click();
    cy.wait("@followUp").its("request.body").should("deep.equal", {
      doctor_id: limId,
      appointment_type_id: serviceId,
      scheduled_datetime: at("14:30", TOMORROW),
    });
    cy.contains('[role="status"]', "Booked a follow-up for Alina Rahman with Dr Lim on Mon, 11 Feb 2030, 2:30 PM")
      .should("be.visible");
  });

  it("tags follow-ups on the grid and names the visit they continue; only completed visits offer one", () => {
    stubAdmin();
    stubSchedule();
    cy.visit(`${web}/staff/schedule`);
    cy.contains('[data-cy="appointment-card"]', "Confirmed").find('[data-cy="follow-up-tag"]').should("have.text", "Follow-up");
    cy.contains('[data-cy="appointment-card"]', "Completed").find('[data-cy="follow-up-tag"]').should("not.exist");
    cy.contains('[data-cy="appointment-card"]', "Confirmed").click();
    cy.get('[data-cy="appointment-details"]').should("contain", "Follow-up to").and("contain", "20 Jan 2030, 3:00 PM visit");
    cy.contains("dialog button", "Book follow-up").should("not.exist");
  });

  it("books a follow-up from a completed ticket on the queue page", () => {
    stubAdmin();
    cy.intercept("GET", "/api/doctors", { body: { doctors: [{ doctor_id: limId, full_name: "Dr Lim" }, { doctor_id: aminahId, full_name: "Dr Aminah" }] } });
    const ticket = {
      ticket_id: "80000000-0000-4000-8000-000000000001",
      appointment_id: completedId,
      is_follow_up: false,
      queue_number: "B-001",
      status: "completed",
      patient_name: "Walk In Wan",
      service: "General Checkup",
      doctor_name: "Dr Lim",
      room_name: "Room 1",
      is_emergency_override: false,
      arrived_at: "2030-02-10T01:00:00.000Z",
      called_at: "2030-02-10T01:10:00.000Z",
      completed_at: "2030-02-10T01:30:00.000Z",
    };
    cy.intercept("GET", "/api/queue/master-view", {
      body: {
        queue_date: DAY,
        doctors: [{ doctor_id: limId, doctor_name: "Dr Lim", current_ticket_id: null, waiting: [], in_progress: [], completed: [ticket] }],
      },
    });
    cy.intercept("POST", `/api/appointments/${completedId}/follow-up`, { statusCode: 201, body: { appointment: {} } }).as("followUp");
    cy.visit(`${web}/staff/queue`);
    cy.contains("section", "Completed").contains("button", "Book follow-up").click();
    cy.get('[data-cy="follow-up-patient"]').should("contain", "Walk In Wan").and("contain", "B-001");
    cy.get("#booking-doctor").should("have.value", limId);
    cy.wait("@availability");
    cy.get("#booking-time").select("13:30");
    cy.contains("button", "Confirm Booking").click();
    cy.wait("@followUp").its("request.body.scheduled_datetime").should("eq", at("13:30", TOMORROW));
    cy.get('[data-cy="booking-panel"]').should("not.exist");
    cy.contains('[role="status"]', "Booked a follow-up for Walk In Wan with Dr Lim").should("be.visible");
  });

  it("keeps the panel open with the API's message when the visit cannot be followed up", () => {
    stubAdmin();
    stubSchedule();
    cy.intercept("POST", `/api/appointments/${completedId}/follow-up`, {
      statusCode: 409,
      body: { error: "Time slot is already taken" },
    }).as("followUp");
    cy.visit(`${web}/staff/schedule`);
    cy.contains('[data-cy="appointment-card"]', "Completed").click();
    cy.contains("dialog button", "Book follow-up").click();
    cy.wait("@availability");
    cy.get("#booking-time").select("13:30");
    cy.contains("button", "Confirm Booking").click();
    cy.wait("@followUp");
    cy.get('[data-cy="booking-panel"]').within(() => {
      cy.contains('[role="alert"]', "Time slot is already taken").should("be.visible");
      cy.get('[data-cy="follow-up-patient"]').should("contain", "Alina Rahman");
    });
  });

  it("shows patients the link on both visits in their records", () => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient-id", role: "patient" } } });
    cy.intercept("GET", "/api/appointments", { body: { appointments: [] } });
    cy.intercept("GET", "/api/appointments/policy-limits", { body: { limit: 5, window_days: 30, used: 0, remaining: 5 } });
    const base = {
      status: "completed",
      booking_channel: "walk_in",
      appointment_type: { appointment_type: "General Checkup" },
      doctor: { full_name: "Dr Lim" },
      cancellation_reason: null,
      queue_ticket: null,
      reschedule_logs: [],
    };
    cy.intercept("GET", "/api/patients/me/records", {
      body: {
        records: [
          {
            ...base,
            appointment_id: followUpId,
            scheduled_datetime: at("14:30", TOMORROW),
            status: "confirmed",
            booking_channel: "online",
            parent: { appointment_id: completedId, scheduled_datetime: "2030-02-09T04:00:00.000Z" },
            follow_ups: [],
          },
          {
            ...base,
            appointment_id: completedId,
            scheduled_datetime: "2030-02-09T04:00:00.000Z",
            parent: null,
            follow_ups: [
              { appointment_id: followUpId, scheduled_datetime: at("14:30", TOMORROW), status: "confirmed" },
              { appointment_id: "50000000-0000-4000-8000-000000000003", scheduled_datetime: at("13:00", TOMORROW), status: "cancelled" },
            ],
          },
        ],
      },
    });
    cy.visit(`${web}/patient/records`);
    cy.get('section[aria-labelledby="upcoming-visits"]').find('[data-cy="follow-up-of"]')
      .should("have.text", "Follow-up to your 9 February 2030 visit");
    cy.get('section[aria-labelledby="past-visits"]').find('[data-cy="follow-up-booked"]')
      .should("have.length", 1).and("contain", "Follow-up booked for Mon, 11 February 2030, 2:30 PM");
  });
});
