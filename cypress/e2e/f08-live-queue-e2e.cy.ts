import { consent, adminEmail, adminPassword, uniqueIc, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
const password = "correct horse battery staple";

(adminEmail && adminPassword ? describe : describe.skip)("F-08 live queue, end to end", () => {
  it("moves the patient forward without a reload when the ticket ahead is completed", () => {
    const unique = Date.now();
    const email = `queue-e2e-${unique}@example.com`;
    const birthDate = "1996-05-12";
    const room = `Queue Room ${unique}`;

    function register(doctorId: string, roomId: string, patient: Record<string, string>) {
      return cy.request("POST", `${web}/api/walkin/register`, {
        ...consent, full_name: "Queue E2E Patient",
        date_of_birth: birthDate,
        gender: "Female",
        home_address: "10 Jalan Mawar",
        home_state: "Selangor",
        home_office_phone: "0387654321",
        mobile_phone: "0112345678",
        next_of_kin_name: "Siti Abdullah",
        next_of_kin_contact: "0198765432",
        auto_rn: true,
        id_type: "ic",
        doctor_id: doctorId,
        room_id: roomId,
        checkin_method: "manual",
        ...patient,
      });
    }

    cy.request("POST", `${web}/api/auth/signup`, {
      ...consent, full_name: "Queue E2E Patient", email, phone_number: "0112345678", date_of_birth: birthDate, password,
    });
    cy.clearCookies();
    cy.request("POST", `${web}/api/auth/login`, { email: adminEmail, password: adminPassword });
    cy.request<{ appointment_types: { appointment_type_id: string }[] }>(`${web}/api/appointment-types`)
      .then(({ body: types }) => {
        const service = { appointment_type_id: types.appointment_types[0].appointment_type_id };
        cy.request("POST", `${web}/api/doctors`, { full_name: `Dr Queue ${unique}` }).then(({ body: doctor }) => {
          cy.request("POST", `${web}/api/rooms`, { name: room }).then(({ body: created }) => {
            const doctorId: string = doctor.doctor.doctor_id;
            const roomId: string = created.room.room_id;
            const firstIc = uniqueIc();
            register(doctorId, roomId, { ...service, id_number: firstIc }).then(({ body: first }) => {
              // Same email and date of birth, so F-07 links this ticket to the account.
              register(doctorId, roomId, { ...service, id_number: `9${firstIc.slice(1)}`, email })
                .then(({ body: second }) => {
                  cy.clearCookies();
                  // The test API runs at 11:00 clinic time on this date.
                  cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);
                  cy.visit(`${web}/login`);
                  cy.get("#email").type(email);
                  cy.get("#password").type(password, { log: false });
                  cy.get("form").submit();
                  cy.contains("a", "View Live Queue").click();
                  cy.contains("section", "Your Ticket")
                    .should("contain", second.queue_ticket.queue_number)
                    .and("contain", "1 patient ahead")
                    .and("contain", `Room: ${room}`);
                  cy.get('section[aria-labelledby="up-next"] li').should("have.length", 2);

                  cy.window().then((window) => { Object.assign(window, { notReloaded: true }); });
                  cy.task("completeQueueTicket", first.queue_ticket.ticket_id);
                  cy.contains("You're next", { timeout: 10000 }).should("be.visible");
                  cy.window().should("have.property", "notReloaded", true);
                });
            });
          });
        });
      });
  });

  it("shows the patient one more ahead when an emergency override jumps them (FR-QUEUE-07)", () => {
    const unique = Date.now();
    const email = `queue-ovr-e2e-${unique}@example.com`;
    const birthDate = "1996-05-13";

    function register(doctorId: string, roomId: string, patient: Record<string, string>) {
      return cy.request("POST", `${web}/api/walkin/register`, {
        ...consent, full_name: "Queue Override Patient",
        date_of_birth: birthDate,
        gender: "Female",
        home_address: "10 Jalan Mawar",
        home_state: "Selangor",
        home_office_phone: "0387654321",
        mobile_phone: "0112345678",
        next_of_kin_name: "Siti Abdullah",
        next_of_kin_contact: "0198765432",
        auto_rn: true,
        id_type: "ic",
        doctor_id: doctorId,
        room_id: roomId,
        checkin_method: "manual",
        ...patient,
      });
    }

    cy.request("POST", `${web}/api/auth/signup`, {
      ...consent, full_name: "Queue Override Patient", email, phone_number: "0112345678", date_of_birth: birthDate, password,
    });
    cy.clearCookies();
    cy.request("POST", `${web}/api/auth/login`, { email: adminEmail, password: adminPassword });
    cy.getCookie("dq_session").then((cookie) => cy.wrap(cookie ? `${cookie.name}=${cookie.value}` : "").as("admin"));
    cy.request<{ appointment_types: { appointment_type_id: string }[] }>(`${web}/api/appointment-types`)
      .then(({ body: types }) => {
        const service = { appointment_type_id: types.appointment_types[0].appointment_type_id };
        cy.request("POST", `${web}/api/doctors`, { full_name: `Dr Override ${unique}` }).then(({ body: doctor }) => {
          cy.request("POST", `${web}/api/rooms`, { name: `Override Room ${unique}` }).then(({ body: created }) => {
            const doctorId: string = doctor.doctor.doctor_id;
            const roomId: string = created.room.room_id;
            const ic = uniqueIc();
            // The patient's own ticket is first in line; the emergency arrives after it.
            register(doctorId, roomId, { ...service, id_number: ic, email }).then(() => {
              // A different person (a different IC), so F-07 does not link this ticket to the patient's account.
              const otherIc = `${(Number(ic[0]) + 1) % 10}${ic.slice(1)}`;
              register(doctorId, roomId, {
                ...service, id_number: otherIc, full_name: "Emergency Walk-in", date_of_birth: "1980-01-01",
              }).then(({ body: emergency }) => {
                cy.get<string>("@admin").then((adminCookie) => {
                  expect(adminCookie, "admin session cookie").to.not.equal("");
                  cy.clearCookies();
                  cy.clock(Date.UTC(2030, 1, 10, 3), ["Date"]);
                  cy.visit(`${web}/login`);
                  cy.get("#email").type(email);
                  cy.get("#password").type(password, { log: false });
                  cy.get("form").submit();
                  cy.contains("a", "View Live Queue").click();
                  cy.contains("section", "Your Ticket").should("contain", "You're next");

                  cy.window().then((window) => { Object.assign(window, { notReloaded: true }); });
                  cy.task("emergencyOverride", {
                    cookie: adminCookie, ticketId: emergency.queue_ticket.ticket_id, reason: "Medical Emergency",
                  });
                  cy.contains("1 patient ahead", { timeout: 10000 }).should("be.visible");
                  cy.window().should("have.property", "notReloaded", true);
                });
              });
            });
          });
        });
      });
  });
});
