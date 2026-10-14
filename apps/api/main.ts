// Entry point. Tracing is imported first so instrumentation loads before the server.
import "./tracing.js";
import dotenv from "dotenv";
import { startServer } from "./server.js";

dotenv.config();
await startServer();
