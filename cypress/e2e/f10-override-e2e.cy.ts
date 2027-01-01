import { consent, adminEmail, adminPassword, signInAsAdmin, uniqueIc, web } from "../support/staff";

// Runs against the real web app, API and database: nothing here is mocked.
// Needs a disposable database; see "Walk-in end-to-end tests" in readme.md.
(adminEmail && adminPassword ? describe : describe.skip)("F-10 Emergency override, end to end", () => {
  it("moves the chosen patient to the front with the reason given and keeps the order", () => {
    const unique = Date.now();
    const doctorName = `Dr Emergency ${unique}`;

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
        cy.request("POST", `${web}/api/rooms`, { name: `Emergency Room ${unique}` }).then(({ body: room }) => {
          const ids = [doctor.doctor.doctor_id, room.room.room_id, serviceId] as const;
          const ic = uniqueIc();
          // Change the first digit so each walk-in is a different person (F-07 matches on IC).
          const variant = (step: number) => `${(Number(ic[0]) + step) % 10}${ic.slice(1)}`;
          register(...ids, ic, "Override First").then(({ body: first }) => {
            register(...ids, variant(1), "Override Second").then(({ body: second }) => {
              register(...ids, variant(2), "Override Third").then(({ body: third }) => {
                const [n1, n2, n3] = [first, second, third].map((entry) => entry.queue_ticket.queue_number as string);

                cy.visit(`${web}/staff/queue`);
                cy.get("main select").first().select(doctorName);
                cy.get('[data-cy="doctor-queue"]').within(() => {
                  // One patient in consultation, so the override lands behind them.
                  cy.contains("button", `Call ${n1}`).click();
                  cy.get('[data-cy="now-serving"]').should("have.text", n1);
                  cy.contains("button", "Emergency override").click();
                });

                cy.get('[data-cy="override-dialog"]').within(() => {
                  cy.get("select").select(`${n3} · Override Third`);
                  cy.get('[data-cy="override-impact"]').should("contain", `${n2} pushed to slot ${n3}`);
                  cy.get("textarea").type("Uncontrolled bleeding after extraction");
                  cy.contains("button", "Confirm Emergency Override").click();
                });
                cy.get('[data-cy="override-dialog"]').should("not.exist");
                cy.contains('[role="status"]', `${n3} moved to the front of the queue.`).should("be.visible");
                cy.contains("section", "Waiting").find('[data-cy="queue-ticket"]').then((rows) => {
                  expect([...rows].map((row) => row.querySelector("p")?.textContent?.slice(0, n3.length))).to.deep.equal([n3, n2]);
                });

                cy.task("findQueueTicket", third.queue_ticket.ticket_id).should("deep.include", {
                  is_emergency_override: true,
                  override_reason: "Uncontrolled bleeding after extraction",
                  original_position: 3,
                  current_position: 2,
                });
                cy.task("findQueueTicket", second.queue_ticket.ticket_id).should("deep.include", { current_position: 3 });

                // Call next now takes the emergency.
                cy.contains("button", `Finish ${n1} and call ${n3}`).click();
                cy.get('[data-cy="now-serving"]').should("have.text", n3);
              });
            });
          });
        });
      });
    });
  });
});
