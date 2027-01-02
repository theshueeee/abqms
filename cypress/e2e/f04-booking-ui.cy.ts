const defaultAppointmentType = {
  appointment_type_id: "10000000-0000-4000-8000-000000000001",
  appointment_type: "General Checkup",
  default_duration_minutes: 30,
};

const scaling = {
  appointment_type_id: "10000000-0000-4000-8000-000000000002",
  appointment_type: "Scaling",
  default_duration_minutes: 60,
};

const defaultDoctor = {
  doctor_id: "20000000-0000-4000-8000-000000000001",
  full_name: "General Clinic Doctor",
};

const upcomingAppointments = [
  {
    appointment_id: "40000000-0000-4000-8000-000000000001",
    scheduled_datetime: "2030-05-15T06:00:00.000Z",
    status: "confirmed",
    appointment_type: defaultAppointmentType,
    doctor: defaultDoctor,
  },
  {
    appointment_id: "40000000-0000-4000-8000-000000000002",
    scheduled_datetime: "2030-05-26T06:30:00.000Z",
    status: "pending",
    appointment_type: { ...defaultAppointmentType, appointment_type: "Scaling", default_duration_minutes: 60 },
    doctor: defaultDoctor,
  },
  {
    appointment_id: "40000000-0000-4000-8000-000000000003",
    scheduled_datetime: "2030-05-20T06:30:00.000Z",
    status: "cancelled",
    appointment_type: { ...defaultAppointmentType, appointment_type: "Consultation" },
    doctor: defaultDoctor,
  },
  {
    appointment_id: "40000000-0000-4000-8000-000000000004",
    scheduled_datetime: "2020-01-01T04:00:00.000Z",
    status: "confirmed",
    appointment_type: { ...defaultAppointmentType, appointment_type: "Past Visit" },
    doctor: defaultDoctor,
  },
];

function interceptAvailability(slotHour = "04:30") {
  cy.intercept("GET", "/api/appointments/availability*", (request) => {
    const url = new URL(request.url);
    const date = url.searchParams.get("date")!;
    request.reply({
      statusCode: 200,
      body: {
        slots: [{ scheduled_datetime: `${date}T${slotHour}:00.000Z` }],
        appointment_type: defaultAppointmentType,
        doctor: defaultDoctor,
      },
    });
  }).as("availability");
}

function chooseService(name = "General Checkup") {
  cy.contains("h1", "Choose a service").should("be.visible");
  cy.contains("button", name).click();
  cy.contains("h1", "Pick Date & Time").should("have.focus");
}

describe("F-04 patient booking", () => {
  beforeEach(() => {
    cy.intercept("GET", "/api/appointment-types", {
      statusCode: 200,
      body: { appointment_types: [defaultAppointmentType, scaling] },
    }).as("services");
    cy.intercept("GET", "/api/auth/me", {
      statusCode: 200,
      body: { user: { id: "patient-id", role: "patient" } },
    }).as("patientSession");
    cy.intercept("GET", "/api/appointments", {
      statusCode: 200,
      body: { appointments: [] },
    }).as("appointmentsGuard");
  });

  it("redirects unauthenticated and staff sessions away from patient routes", () => {
    cy.intercept("GET", "/api/auth/me", {
      statusCode: 401,
      body: { error: "Authentication required" },
    }).as("unauthenticated");
    cy.visit("http://localhost:3000/patient/dashboard");
    cy.location("pathname").should("eq", "/login");

    cy.visit("http://localhost:3000/patient/book");
    cy.location("pathname").should("eq", "/login");

    cy.intercept("GET", "/api/auth/me", {
      statusCode: 200,
      body: { user: { id: "staff-id", role: "admin" } },
    }).as("staffSession");
    cy.intercept("GET", "/api/appointments", {}).as("patientAppointments");
    cy.intercept("GET", "/api/accounts/review*", {
      statusCode: 200,
      body: { items: [], counts: { all: 0, flagged: 0, suspended: 0, warned: 0 }, page: 1, page_size: 10, total: 0 },
    });

    cy.visit("http://localhost:3000/patient/dashboard");
    cy.location("pathname").should("eq", "/staff/compliance");
    cy.contains("h2", "Upcoming Appointments").should("not.exist");
    cy.get("@patientAppointments.all").should("have.length", 0);
  });

  it("navigates from the patient dashboard to booking", () => {
    cy.visit("http://localhost:3000/patient/dashboard");
    cy.contains("a", "Book an appointment").click();
    cy.location("pathname").should("eq", "/patient/book");
  });

  it("lists upcoming appointments and hides past or cancelled ones", () => {
    cy.intercept("GET", "/api/appointments", {
      statusCode: 200,
      body: { appointments: upcomingAppointments },
    }).as("appointmentList");

    cy.visit("http://localhost:3000/patient/dashboard");
    cy.contains("h2", "Upcoming Appointments").should("be.visible");
    cy.contains("h3", "General Checkup").should("be.visible");
    cy.contains("Confirmed").should("be.visible");
    cy.contains("Wed, 2:00 PM").should("be.visible");
    cy.contains("General Clinic Doctor").should("be.visible");
    cy.contains("h3", "Scaling").should("be.visible");
    cy.contains("Pending").should("be.visible");
    cy.contains("Consultation").should("not.exist");
    cy.contains("Past Visit").should("not.exist");
  });

  it("shows an empty upcoming state when there are no appointments", () => {
    cy.visit("http://localhost:3000/patient/dashboard");
    cy.contains("No upcoming appointments.").should("be.visible");
  });

  it("books the chosen service with the server-side doctor default, once", () => {
    interceptAvailability();
    cy.intercept("POST", "/api/appointments", {
      statusCode: 201,
      body: {
        appointment: {
          appointment_id: "30000000-0000-4000-8000-000000000001",
          scheduled_datetime: "2030-01-11T04:30:00.000Z",
          appointment_type: scaling,
          doctor: defaultDoctor,
        },
      },
    }).as("booking");

    cy.visit("http://localhost:3000/patient/book");
    cy.wait(["@patientSession", "@services"]);
    cy.get("[aria-current=step]").should("contain", "Service");
    cy.contains("button", "Scaling").should("be.visible");
    cy.get("@availability.all").should("have.length", 0);
    chooseService("Scaling");

    cy.wait("@availability").its("request.query.appointment_type_id").should("eq", scaling.appointment_type_id);
    cy.get("[aria-current=step]").should("contain", "Time");
    cy.contains("Service: Scaling").should("be.visible");
    cy.contains("General Outpatient Clinic").should("not.exist");

    cy.get("button").filter(':contains("Available")').first().click();
    cy.contains("h1", "Check your booking").should("have.focus");
    cy.get("[aria-current=step]").should("contain", "Confirm");
    cy.get("section[aria-label='Booking details']").should("contain", "Scaling").and("contain", "12:30 PM");
    cy.get("@booking.all").should("have.length", 0);
    cy.contains("button", "Confirm booking").dblclick();
    cy.wait("@booking").its("request.body").then((body: Record<string, unknown>) => {
      expect(body).to.have.property("scheduled_datetime");
      expect(body).to.have.property("appointment_type_id", scaling.appointment_type_id);
      expect(body).to.not.have.property("doctor_id");
    });
    cy.contains("Appointment booked").should("be.visible");
    cy.get("@booking.all").should("have.length", 1);
    cy.contains("Scaling · General Clinic Doctor").should("be.visible");

    cy.intercept("GET", "/api/appointments", {
      statusCode: 200,
      body: {
        appointments: [
          {
            appointment_id: "30000000-0000-4000-8000-000000000001",
            scheduled_datetime: "2030-01-11T04:30:00.000Z",
            status: "confirmed",
            appointment_type: scaling,
            doctor: defaultDoctor,
          },
        ],
      },
    }).as("appointmentsAfterBooking");
    cy.contains("a", "Return to dashboard").click();
    cy.location("pathname").should("eq", "/patient/dashboard");
    cy.contains("h3", "Scaling").should("be.visible");
    cy.contains("Confirmed").should("be.visible");
  });

  it("lets the patient change the service and loads its slots", () => {
    interceptAvailability();
    cy.visit("http://localhost:3000/patient/book");
    chooseService();
    cy.wait("@availability").its("request.query.appointment_type_id").should("eq", defaultAppointmentType.appointment_type_id);
    cy.contains("button", "Change service").click();
    chooseService("Scaling");
    // The latest request: in development React loads twice, so the next one may repeat the first service.
    cy.get("@availability.all").should((calls) => {
      const latest = calls[calls.length - 1] as unknown as { request: { query: Record<string, string> } };
      expect(latest.request.query.appointment_type_id).to.eq(scaling.appointment_type_id);
    });
  });

  it("offers a retry when services fail to load, and says when there are none", () => {
    cy.intercept("GET", "/api/appointment-types", { statusCode: 500, body: { error: "Unable to list appointment types" } });
    cy.visit("http://localhost:3000/patient/book");
    cy.contains("[role=alert]", "Unable to list appointment types").should("be.visible");
    cy.intercept("GET", "/api/appointment-types", { body: { appointment_types: [] } });
    cy.contains("button", "Try again").click();
    cy.contains("No services can be booked online right now.").should("be.visible");
  });

  it("fits a phone screen", () => {
    interceptAvailability();
    cy.viewport(320, 700);
    cy.visit("http://localhost:3000/patient/book");
    cy.contains("button", "Scaling").should("be.visible");
    cy.document().its("documentElement.scrollWidth").should("be.lte", 320);
    chooseService("Scaling");
    cy.contains("button", "Available").click();
    cy.contains("button", "Confirm booking").should("be.visible");
    cy.document().its("documentElement.scrollWidth").should("be.lte", 320);
  });

  it("goes back to the chosen date to change the time, without booking", () => {
    interceptAvailability();
    cy.intercept("POST", "/api/appointments", { statusCode: 500, body: {} }).as("booking");
    cy.clock(new Date(2030, 0, 11, 9).getTime(), ["Date"]);
    cy.visit("http://localhost:3000/patient/book");
    chooseService();
    cy.contains("button", /^16$/).click();
    cy.contains("h2", "16 Jan").should("be.visible");
    cy.contains("button", "Available").click();
    cy.contains("Wednesday, 16 January 2030").should("be.visible");
    cy.contains("button", "Change time").click();
    cy.contains("h1", "Pick Date & Time").should("have.focus");
    cy.contains("button", /^16$/).should("have.attr", "aria-pressed", "true");
    cy.contains("button", "Available").should("be.visible");
    cy.get("@booking.all").should("have.length", 0);
  });

  it("disables weekends and starts on the next weekday", () => {
    interceptAvailability();
    cy.clock(new Date(2030, 0, 11, 9).getTime(), ["Date"]); // a Friday
    cy.visit("http://localhost:3000/patient/book");
    chooseService();
    cy.wait("@availability").its("request.query.date").should("eq", "2030-01-14");
    cy.contains("button", /^12$/).should("be.disabled");
    cy.contains("button", /^13$/).should("be.disabled");
    cy.contains("button", /^14$/).should("be.enabled").and("have.attr", "aria-pressed", "true");
  });

  it("shows conflict errors without leaving the booking page", () => {
    interceptAvailability();
    cy.intercept("POST", "/api/appointments", {
      statusCode: 409,
      body: { error: "Time slot is already taken" },
    });

    cy.visit("http://localhost:3000/patient/book");
    chooseService();
    cy.get("button").filter(':contains("Available")').first().click();
    cy.contains("button", "Confirm booking").click();
    cy.contains("Time slot is already taken").should("be.visible");
    cy.contains("button", "Change time").click();
    cy.contains("Time slot is already taken").should("not.exist");
    cy.contains("button", "Available").should("be.visible");
    cy.location("pathname").should("eq", "/patient/book");
  });
});

