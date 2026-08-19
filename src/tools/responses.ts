import { ToolResponse } from "./types.js";

// Every tool but discord_login needs a live gateway connection, and each one reports
// the same thing when it does not have one.
export function notLoggedIn(): ToolResponse {
  return {
    content: [{ type: "text", text: "Discord client not logged in." }],
    isError: true
  };
}
