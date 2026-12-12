import { createApp } from "./app";
// Imports the application factory that creates the Express middleware and route graph.
import { config } from "./config";
// Imports validated environment configuration, including the API listening port.

const app = createApp();
// Creates a configured Express application instance before it is started.

app.listen(config.API_PORT, () => {
  // Starts an HTTP listener on the configured port and defines a callback for successful startup.
  console.log(`DentaQueue API listening on port ${config.API_PORT}`);
  // Prints a startup confirmation containing the actual configured listening port.
});
// Completes the listener setup and keeps the Node process running for incoming requests.
