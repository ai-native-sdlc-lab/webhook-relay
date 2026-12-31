import { readFileSync } from "node:fs";
import { loadConfig } from "./config.js";
import { logToStdout as log } from "./log.js";
import { createRelay } from "./server.js";

const config = loadConfig(readFileSync(process.argv[2] ?? "config.json", "utf8"), process.env);
const relay = createRelay(config);

relay.server.listen(config.port, () => log("info", "started", { port: config.port }));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    log("info", "stopping", { signal });
    void relay.close().then(() => log("info", "stopped"));
  });
}
