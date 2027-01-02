const doctor = {
  doctor_id: "20000000-0000-4000-8000-000000000001",
  full_name: "General Clinic Doctor",
};

const room = {
  room_id: "30000000-0000-4000-8000-000000000001",
  name: "General Clinic Room",
};

const appointmentType = {
  appointment_type_id: "10000000-0000-4000-8000-000000000001",
  appointment_type: "General Checkup",
};

const queueTicket = {
  ticket_id: "30000000-0000-4000-8000-000000000001",
  queue_number: "B-001",
};

function stubWalkinPage() {
  cy.intercept("GET", "/api/auth/me", {
    statusCode: 200,
    body: { user: { id: "1", role: "admin" } },
  });
  cy.intercept("GET", "/api/doctors", { statusCode: 200, body: { doctors: [doctor] } });
  cy.intercept("GET", "/api/rooms", { statusCode: 200, body: { rooms: [room] } });
  cy.intercept("GET", "/api/appointment-types", {
    statusCode: 200,
    body: { appointment_types: [appointmentType] },
  });
  cy.intercept("GET", "/api/timeblocks", { statusCode: 200, body: { timeblocks: [] } });
}

function fillWalkinDetails(enterIdNumber = true, autoRn = false) {
  cy.get("#full-name").clear().type("Ahmad bin Abdullah");
  if (!autoRn) cy.get("#registration-no").type("RN-TEST-001");
  else cy.get("#auto-rn").check();
  cy.get("#registration-date").type("2030-02-10");
  cy.get("#title").type("Mr");
  cy.get("#gender").clear().type("Male");
  cy.get("#date-of-birth").type("1995-04-10");
  cy.get("#nationality").clear().type("Malaysian");
  cy.get("#referred-by").type("Clinic");
  cy.get("#home-address").clear().type("10 Jalan Mawar");
  cy.get("#home-postcode").clear().type("43000");
  cy.get("#home-city").clear().type("Kajang");
  cy.get("#home-state").clear().type("Selangor");
  cy.get("#home-office-phone").type("0387654321");
  cy.get("#mobile-phone").type("0123456789");
  cy.get("#patient-email").type("ahmad@example.com");
  cy.get("#use-parent-id-number").check();
  cy.get("#external-patient").check();
  cy.get("#next-of-kin-name").type("Siti Abdullah");
  cy.get("#next-of-kin-relationship").type("Parent");
  cy.get("#next-of-kin-contact").type("0198765432");
  cy.get("#next-of-kin-email").type("siti@example.com");
  cy.get("#next-of-kin-address").type("15 Jalan Kenanga");
  cy.get("#matric-no").type("A12345");
  cy.get("#year-of-study").select("Year 3");
  cy.get("#faculty").type("Dentistry");
  cy.get("#privacy-consent").check();
  if (enterIdNumber) cy.get("#id-number").clear().type("950101145123");
  cy.get("#doctor").select(doctor.doctor_id);
  cy.get("#room").select(room.room_id);
  cy.get("#appointment-type").select(appointmentType.appointment_type_id);
}

describe("F-07 staff walk-in registration", () => {
  it("registers manual details and displays the returned queue number", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 201,
      body: { appointment: { appointment_id: "40000000-0000-4000-8000-000000000001" }, queue_ticket: queueTicket },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.contains("h1", "Walk-In Registration").should("be.visible");
    // FR-WALKIN-21: not needed for a dental visit, so not asked.
    for (const label of ["Race", "Religion", "Marital Status", "Occupation", "OKU No", "Office Address"]) {
      cy.contains("label", label).should("not.exist");
    }
    fillWalkinDetails();
    cy.contains("button", "Save & Add to Queue").click();

    cy.wait("@registerWalkin").its("request.body").should("deep.include", {
      doctor_id: doctor.doctor_id,
      room_id: room.room_id,
      appointment_type_id: appointmentType.appointment_type_id,
      full_name: "Ahmad bin Abdullah",
      registration_no: "RN-TEST-001",
      registration_date: "2030-02-10",
      auto_rn: false,
      date_of_birth: "1995-04-10",
      title: "Mr",
      gender: "Male",
      nationality: "Malaysian",
      referred_by: "Clinic",
      home_address: "10 Jalan Mawar",
      home_postcode: "43000",
      home_city: "Kajang",
      home_state: "Selangor",
      home_office_phone: "0387654321",
      mobile_phone: "0123456789",
      email: "ahmad@example.com",
      use_parent_id_number: true,
      is_external_patient: true,
      next_of_kin_name: "Siti Abdullah",
      next_of_kin_relationship: "Parent",
      next_of_kin_contact: "0198765432",
      next_of_kin_email: "siti@example.com",
      next_of_kin_address: "15 Jalan Kenanga",
      matric_no: "A12345",
      year_of_study: 3,
      faculty: "Dentistry",
      privacy_consent: true,
      privacy_notice_version: "2027-01-01",
      ai_consent: false,
      id_type: "ic",
      id_number: "950101145123",
      checkin_method: "manual",
      is_checkin_verified: false,
    });
    cy.contains("h2", "Walk-in registered").should("be.visible");
    cy.contains("Assigned to General Clinic Doctor in General Clinic Room").should("be.visible");
    cy.contains("B-001").should("be.visible");
  });

  it("FR-WALKIN-26: asks staff to fill in the details properly when the API rejects them", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/register", { statusCode: 400, body: { error: "Invalid request" } });
    cy.visit("http://localhost:3000/staff/walk-ins");
    fillWalkinDetails();
    cy.contains("button", "Save & Add to Queue").click();
    cy.contains("Please fill in all the details properly and try again.").should("be.visible");
    cy.contains("Invalid request").should("not.exist");
    cy.get("#full-name").should("have.value", "Ahmad bin Abdullah");
  });

  it("derives Age from Date of Birth and sends Auto RN without a manual number", () => {
    stubWalkinPage();
    cy.clock(Date.UTC(2030, 1, 10), ["Date"]);
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 201,
      body: {
        appointment: { appointment_id: "40000000-0000-4000-8000-000000000001" },
        queue_ticket: queueTicket,
        patient: { patient_id: "50000000-0000-4000-8000-000000000001", registration_no: "RN-20300210-ABCDEF12", age: 29 },
      },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    fillWalkinDetails(true, true);
    cy.get("#date-of-birth").clear().type("2000-02-11");
    cy.get("#age").should("have.value", "29");
    cy.get("#registration-no").should("be.disabled");
    cy.contains("button", "Save & Add to Queue").click();

    cy.wait("@registerWalkin").its("request.body").should((body) => {
      expect(body.auto_rn).to.equal(true);
      expect(body.registration_no).to.equal(undefined);
    });
    cy.contains("B-001").should("be.visible");
  });

  it("sends an ID image as multipart data and uses the detected number", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/ocr", (request) => {
      expect(request.headers["content-type"]).to.include("multipart/form-data");
      request.reply({
        statusCode: 200,
        body: {
          parsed_fields: {
            id_type: "ic", id_number: "950101145123", full_name: "TEST PATIENT",
            date_of_birth: "1995-01-01", gender: "Male", nationality: "Malaysian",
            home_address: "NO 1 JALAN CONTOH", home_postcode: "43000", home_city: "Kajang", home_state: "Selangor",
          },
          unsure_fields: [],
          image_retained: false,
        },
      });
    }).as("readId");
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 201,
      body: { appointment: { appointment_id: "40000000-0000-4000-8000-000000000001" }, queue_ticket: queueTicket },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.contains("For the most accurate results, use your phone to take the picture.").should("be.visible");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.from("sample image"),
      fileName: "id.png",
      mimeType: "image/png",
    }, { force: true });
    cy.wait("@readId");
    cy.contains("ID number detected").should("be.visible");
    cy.get("#id-number").should("have.value", "950101145123");
    cy.get("#full-name").should("have.value", "TEST PATIENT");
    cy.get("#date-of-birth").should("have.value", "1995-01-01");
    cy.get("#age").invoke("val").should("match", /^\d+$/);
    cy.get("#gender").should("have.value", "Male");
    cy.get("#nationality").should("have.value", "Malaysian");
    cy.get("#home-address").should("have.value", "NO 1 JALAN CONTOH");
    cy.get("#home-postcode").should("have.value", "43000");
    cy.get("#home-city").should("have.value", "Kajang");
    cy.get("#home-state").should("have.value", "Selangor");
    cy.contains("I verified the detected ID number against the document").find("input").check();
    fillWalkinDetails(false);
    cy.get("#id-number").should("have.value", "950101145123");
    cy.contains("button", "Save & Add to Queue").click();
    cy.wait("@registerWalkin").its("request.body").should("deep.include", {
      checkin_method: "ocr",
      is_checkin_verified: true,
    });
    cy.contains("B-001").should("be.visible");
  });

  it("does not keep the previous card's details when the next scan misses them", () => {
    stubWalkinPage();
    const scan = (fields: object, unsure: string[] = []) => {
      cy.intercept("POST", "/api/walkin/ocr", { body: { parsed_fields: { id_type: "ic", ...fields }, unsure_fields: unsure, image_retained: false } });
      cy.get("#id-image").selectFile({
        contents: Cypress.Buffer.from("sample image"), fileName: "id.png", mimeType: "image/png",
      }, { force: true });
    };
    cy.visit("http://localhost:3000/staff/walk-ins");
    scan({ id_number: "950101145123", full_name: "FIRST PATIENT", date_of_birth: "1995-01-01", gender: "Male", nationality: "Malaysian", home_address: "NO 1 JALAN CONTOH", home_state: "Selangor" }, ["full_name"]);
    cy.contains("Hard to read, so may be wrong: name.").should("be.visible");
    cy.get("#full-name").should("have.value", "FIRST PATIENT");
    cy.get("#nationality").clear().type("Typed by staff");
    scan({ id_number: "880702106078", full_name: null, date_of_birth: "1988-07-02", gender: "Female", nationality: null });
    cy.get("#id-number").should("have.value", "880702106078");
    cy.contains("Couldn’t read: name, nationality, home address").should("be.visible");
    cy.get("#full-name").should("have.value", "");
    cy.get("#gender").should("have.value", "Female");
    cy.get("#home-address").should("have.value", "");
    cy.get("#home-state").should("have.value", "");
    cy.get("#nationality").should("have.value", "Typed by staff");
  });

  /** Replaces the camera with a made-up card held in the frame, optionally out of focus. */
  function visitWithCamera(blur: number, tracks: MediaStreamTrack[] = []) {
    cy.fixture("sample-id-photo.jpg", "base64").then((card) => {
      cy.visit("http://localhost:3000/staff/walk-ins", {
        onBeforeLoad(win) {
          win.navigator.mediaDevices.getUserMedia = async () => {
            const image = new win.Image();
            image.src = `data:image/jpeg;base64,${card}`;
            await image.decode();
            const canvas = win.document.createElement("canvas");
            [canvas.width, canvas.height] = [1920, 1080];
            const context = canvas.getContext("2d")!;
            const draw = () => {
              context.filter = blur ? `blur(${blur}px)` : "none";
              // The part of the sample photo around the card, in the camera's shape.
              context.drawImage(image, 220, 285, 1560, 877.5, 0, 0, canvas.width, canvas.height);
            };
            draw();
            win.setInterval(draw, 50);
            const stream = canvas.captureStream(20);
            tracks.push(...stream.getTracks());
            return stream;
          };
        },
      });
    });
    cy.contains("button", "Scan IC with camera").click();
  }

  it("FR-WALKIN-24: photographs a card with the camera and scans it", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/ocr", {
      body: { parsed_fields: { id_type: "ic", id_number: "950410141234", full_name: "AHMAD CONTOH BIN SAMPLE" }, unsure_fields: [], image_retained: false },
    }).as("readId");
    const tracks: MediaStreamTrack[] = [];
    visitWithCamera(0, tracks);
    cy.get('[data-testid="card-frame"]').should("be.visible");
    cy.contains("button", "Take photo").click();
    cy.get('img[alt="The photo you took"]').should("be.visible");
    cy.contains("looks blurry").should("not.exist");
    cy.contains("button", "Use photo").click();
    cy.wait("@readId").its("request.headers.content-type").should("include", "multipart/form-data");
    cy.get("dialog").should("not.exist");
    cy.get("#id-number").should("have.value", "950410141234");
    cy.then(() => expect(tracks.map((track) => track.readyState)).to.include("ended").and.not.include("live"));
  });

  it("FR-WALKIN-24: warns about a blurry camera photo and allows a retake", () => {
    stubWalkinPage();
    visitWithCamera(5);
    cy.contains("button", "Take photo").click();
    cy.contains('[role="status"]', "looks blurry").should("be.visible");
    cy.contains("button", "Use anyway").should("be.visible");
    cy.contains("button", "Retake").click();
    cy.contains("button", "Take photo").should("be.enabled");
    cy.contains("button", "Cancel").click();
    cy.get("dialog").should("not.exist");
  });

  it("FR-WALKIN-24: explains a blocked camera and keeps upload available", () => {
    stubWalkinPage();
    cy.visit("http://localhost:3000/staff/walk-ins", {
      onBeforeLoad(win) {
        win.navigator.mediaDevices.getUserMedia = () => Promise.reject(new win.DOMException("", "NotAllowedError"));
      },
    });
    cy.contains("button", "Scan IC with camera").click();
    cy.contains('[role="alert"]', "Camera access is blocked").should("be.visible");
    cy.contains("button", "Take photo").should("not.exist");
    cy.contains("button", "Cancel").click();
    cy.get("#id-image").should("be.enabled");
  });

  it("keeps manual entry available when OCR fails", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/ocr", {
      statusCode: 502,
      body: { error: "OCR unavailable", fallback_required: true },
    });
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 201,
      body: { appointment: { appointment_id: "40000000-0000-4000-8000-000000000001" }, queue_ticket: queueTicket },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.from("sample image"),
      fileName: "id.png",
      mimeType: "image/png",
    }, { force: true });
    cy.contains("OCR unavailable").should("be.visible");
    cy.contains("Enter the ID details manually to continue.").should("be.visible");
    cy.get("#id-number").should("be.enabled").type("950101145123");
    fillWalkinDetails();
    cy.contains("button", "Save & Add to Queue").click();
    cy.wait("@registerWalkin").its("request.body").should("deep.include", {
      checkin_method: "manual",
      is_checkin_verified: false,
    });
  });

  it("rejects unsupported image types without blocking manual entry", () => {
    stubWalkinPage();
    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.from("not an image"),
      fileName: "id.txt",
      mimeType: "text/plain",
    }, { force: true });

    cy.contains("Choose a JPG or PNG image.").should("be.visible");
    cy.get("#id-number").should("be.enabled");
  });

  it("rejects images larger than the API upload limit", () => {
    stubWalkinPage();
    cy.visit("http://localhost:3000/staff/walk-ins");
    cy.get("#id-image").selectFile({
      contents: Cypress.Buffer.alloc(5 * 1024 * 1024 + 1),
      fileName: "large-id.png",
      mimeType: "image/png",
    }, { force: true });

    cy.contains("The image must be 5 MB or smaller.").should("be.visible");
    cy.get("#id-number").should("be.enabled");
  });

  it("preserves entered details when the API refuses PM registration", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/register", {
      statusCode: 409,
      body: { error: "Walk-in registration is available in AM mode only" },
    }).as("registerWalkin");

    cy.visit("http://localhost:3000/staff/walk-ins");
    fillWalkinDetails();
    cy.contains("button", "Save & Add to Queue").click();

    cy.wait("@registerWalkin");
    cy.contains('[role="alert"]', "Walk-in registration is available in AM mode only").should("be.visible");
    cy.get("#full-name").should("have.value", "Ahmad bin Abdullah");
  });

  it("blocks submission until both a doctor and a room are chosen", () => {
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/register", cy.spy().as("registerSpy"));
    cy.visit("http://localhost:3000/staff/walk-ins");
    fillWalkinDetails();

    cy.get("#room").find("option").should("have.length", 2).and("contain", room.name);
    for (const field of ["#doctor", "#room"]) {
      const chosen = field === "#doctor" ? doctor.doctor_id : room.room_id;
      cy.get(field).select("");
      cy.contains("button", "Save & Add to Queue").click();
      cy.get(`${field}:invalid`).should("exist");
      cy.get(field).select(chosen);
    }
    cy.get("@registerSpy").should("not.have.been.called");
  });

  for (const { label, path, body } of [
    { label: "doctor", path: "/api/doctors", body: { doctors: [] } },
    { label: "visiting room", path: "/api/rooms", body: { rooms: [] } },
  ]) {
    it(`disables registration and explains why when there is no ${label}`, () => {
      stubWalkinPage();
      cy.intercept("GET", path, { statusCode: 200, body });
      cy.visit("http://localhost:3000/staff/walk-ins");

      cy.contains('[role="alert"]', `no active ${label}`).should("be.visible");
      cy.contains("button", "Save & Add to Queue").should("be.disabled");
    });
  }

  it("reloads the lists and keeps the form when the chosen room was deleted", () => {
    const otherRoom = { room_id: "30000000-0000-4000-8000-000000000002", name: "Room 2" };
    stubWalkinPage();
    cy.intercept("POST", "/api/walkin/register", { statusCode: 404, body: { error: "Room not found" } }).as("registerWalkin");
    cy.visit("http://localhost:3000/staff/walk-ins");
    fillWalkinDetails();
    cy.intercept("GET", "/api/rooms", { statusCode: 200, body: { rooms: [otherRoom] } }).as("reloadRooms");
    cy.contains("button", "Save & Add to Queue").click();

    cy.wait(["@registerWalkin", "@reloadRooms"]);
    cy.contains('[role="alert"]', "Room not found").should("be.visible");
    cy.get("#room").should("have.value", "").and("contain", otherRoom.name).and("not.contain", room.name);
    cy.get("#doctor").should("have.value", doctor.doctor_id);
    cy.get("#full-name").should("have.value", "Ahmad bin Abdullah");
  });

  it("keeps the form usable without horizontal overflow on mobile", () => {
    stubWalkinPage();
    cy.viewport(390, 844);
    cy.visit("http://localhost:3000/staff/walk-ins");

    cy.contains("h1", "Walk-In Registration").should("be.visible");
    cy.get("#full-name").should("be.visible");
    cy.get("#doctor").should("be.visible");
    cy.get("#room").should("be.visible");
    cy.document().its("documentElement.scrollWidth").should("be.lte", 390);
  });
});
