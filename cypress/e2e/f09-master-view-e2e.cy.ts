import { consent, adminEmail, adminPassword, signInAsAdmin, uniqueIc, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
(adminEmail && adminPassword ? describe : describe.skip)("F-09 Master View, end to end", () => {
  it("calls walk-ins in order and finishes their visits", () => {
    const unique = Date.now();
    const doctorName = `Dr Master ${unique}`;

    function register(doctorId: string, roomId: string, serviceId: string, idNumber: string, name: string) {
      return cy.request("POST", `${web}/api/walkin/register`, {
        ...consent, full_name: name,
        date_of_birth: "1994-03-02",
        gender: "Male",
        home_address: "5 Jalan Kenanga",
        home_state: "Selangor",
        home_office_phone: "0387654321",
        mobile_phone: "0112345678",
        next_of_kin_name: "Ahmad Ali",
        next_of_kin_contact: "0198765432",
        auto_rn: true,
        id_type: "ic",
        id_number: idNumber,
        doctor_id: doctorId,
        room_id: roomId,
        appointment_type_id: serviceId,
        checkin_method: "manual",
      });
    }

    signInAsAdmin();
    cy.request<{ appointment_types: { appointment_type_id: string }[] }>(`${web}/api/appointment-types`).then(({ body }) => {
      const serviceId = body.appointment_types[0].appointment_type_id;
      cy.request("POST", `${web}/api/doctors`, { full_name: doctorName }).then(({ body: doctor }) => {
        cy.request("POST", `${web}/api/rooms`, { name: `Master Room ${unique}` }).then(({ body: room }) => {
          const ic = uniqueIc();
          register(doctor.doctor.doctor_id, room.room.room_id, serviceId, ic, "Master First").then(({ body: first }) => {
            register(doctor.doctor.doctor_id, room.room.room_id, serviceId, `8${ic.slice(1)}`, "Master Second").then(({ body: second }) => {
              const firstNumber: string = first.queue_ticket.queue_number;
              const secondNumber: string = second.queue_ticket.queue_number;

              cy.visit(`${web}/staff/queue`);
              cy.get("select").select(doctorName);
              cy.get('[data-cy="doctor-queue"]').within(() => {
                cy.contains("section", "Waiting").find('[data-cy="queue-ticket"]').should("have.length", 2);
                cy.contains("button", `Call ${firstNumber}`).click();
                cy.get('[data-cy="now-serving"]').should("have.text", firstNumber);
                cy.contains("section", "In progress").should("contain", "Master First");

                cy.contains("button", `Finish ${firstNumber} and call ${secondNumber}`).click();
                cy.get('[data-cy="now-serving"]').should("have.text", secondNumber);
                cy.contains("section", "Completed").should("contain", "Master First");

                cy.contains("button", `Finish ${secondNumber}`).click();
                cy.get('[data-cy="now-serving"]').should("have.text", "No one");
                cy.contains("button", "Call next").should("be.disabled");
              });

              cy.task("findQueueTicket", first.queue_ticket.ticket_id).should("deep.include", {
                queue_status: "completed",
                appointment_status: "completed",
              });
              cy.task("findQueueTicket", second.queue_ticket.ticket_id).should("deep.include", {
                queue_status: "completed",
                appointment_status: "completed",
              });
            });
          });
        });
      });
    });
  });
});
