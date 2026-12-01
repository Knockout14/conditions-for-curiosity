import { isSessionId } from "./_lib/input.mjs";

// The one-time move from the old web address to the new one. A family taps
// "Move my progress" on the old app, which posts a plain form here at the new
// address. This hands the progress straight back to their browser as a cookie
// and sends them to the app, where site/app/app.js takes it from there.
//
// Nothing is stored or logged, the same as remember-state: the state goes in
// and the same bytes come back out to the caller's own device. It arrives in
// the request body, so it's never part of a web address.
//
// The cookie has its own name and a short life. It never overwrites the
// backup cookie (cfc_state): a family may already have a setup here, and
// app.js keeps that one.
const OLD_ORIGIN = "https://conditionsforcuriosity.netlify.app";
const OLD_APP = `${OLD_ORIGIN}/app/`;
const COOKIE = "cfc_moved";
const MAX_STATE_BYTES = 2800; // as remember-state; app.js checks it first
const MAX_BODY_CHARS = MAX_STATE_BYTES * 3 + 100; // form encoding triples at worst
const MAX_AGE = 10 * 60; // read as soon as the app opens

// A person sees these, since the browser has left the old app by now.
const refuse = (status) =>
  new Response(`That didn't go through. Your progress is still saved at the old address: ${OLD_APP}`, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

export default async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Only the old app may send progress here. Browsers set Origin themselves on
  // a cross-site form post, so another site can't pass this and plant a state
  // of its choosing on a family's device. A missing Origin is refused too.
  const type = req.headers.get("content-type") || "";
  if (req.headers.get("origin") !== OLD_ORIGIN || !type.startsWith("application/x-www-form-urlencoded")) {
    return refuse(403);
  }

  const body = await req.text();
  if (body.length > MAX_BODY_CHARS) return refuse(413);
  const raw = new URLSearchParams(body).get("state") || "";
  if (Buffer.byteLength(raw) > MAX_STATE_BYTES) return refuse(413);
  let state;
  try {
    state = JSON.parse(raw);
  } catch {
    return refuse(400);
  }
  if (!state || typeof state !== "object" || Array.isArray(state) || !isSessionId(state.sessionId)) {
    return refuse(400);
  }

  const value = Buffer.from(JSON.stringify(state)).toString("base64url");
  return new Response(null, {
    status: 303, // the browser follows with an ordinary GET
    headers: {
      location: "/app/",
      "set-cookie": `${COOKIE}=${value}; Path=/app; Max-Age=${MAX_AGE}; SameSite=Lax; Secure`,
      "cache-control": "no-store",
    },
  });
};

export const config = {
  path: "/api/move-progress",
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
