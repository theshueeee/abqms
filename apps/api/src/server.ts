import { createApp } from "./app";
// Imports the application factory that creates the Express middleware and route graph.
import { config } from "./config";
// Imports validated environment configuration, including the API listening port.
import { startNoShowSweep } from "./appointments/no-show-sweep";
// Imports the OQ-24 sweep that turns unattended bookings into no-shows when their check-in window ends.
import { clinicNow } from "./queue/routes";
import { startReminderJob } from "./notifications/reminder-job";
import { startCleanup } from "./retention/cleanup";
// Imports the F-14 day-before reminder job.
// Imports the clinic clock, which tests can pin with CLINIC_MOCK_NOW.

const app = createApp();
// Creates a configured Express application instance before it is started.

app.listen(config.API_PORT, () => {
  // Starts an HTTP listener on the configured port and defines a callback for successful startup.
  console.log(`DentaQueue API listening on port ${config.API_PORT}`);
  // Prints a startup confirmation containing the actual configured listening port.
  startNoShowSweep(clinicNow);
  // Runs the no-show sweep now and every minute (FR-CHKIN-07); only the server starts it, never tests.
  startReminderJob(clinicNow);
  startCleanup();
  // Sends tomorrow's reminders from 08:00 clinic time, checking every minute (FR-NOTIF-02).
});
// Completes the listener setup and keeps the Node process running for incoming requests.
