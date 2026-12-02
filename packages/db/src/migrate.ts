import { migrate } from "./client.js";

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL_DIRECT or DATABASE_URL is required");
  process.exit(1);
}
await migrate(url);
console.log("migrations applied");
