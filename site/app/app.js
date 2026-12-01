/* Conditions for Curiosity — app
   Shared client-side state. No backend yet (per docs/app-v1-spec-2026-09-01.md
   §2): continuity rests on this device, via a random session id and a
   localStorage record of onboarding progress. Nothing here is sent
   anywhere — it's a placeholder for the lightweight backend described
   in the spec, so the shape (session id, name, email, age band) matches
   what that backend will eventually receive. */

(function (global) {
  const STORAGE_KEY = "cfc_app_state";

  /* Every screen that renders a question interpolates bank-sourced text
     (text/domain/tag/citation) straight into innerHTML template strings.
     The bank is founder-curated today, not free user input, so this isn't
     exploitable right now — but it's the same gap repeated across four
     files, and the bank's editing path (a markdown file, hand-parsed) has
     no HTML-safety review of its own. Escape once, share everywhere. */
  /* Shared failure UI for the three screens that load bank data over the
     network (open/complete/pick, via fetchWeeklyCandidates or
     fetchQuestionsByIds). Before this, an unreachable Function just left
     whatever container it was filling permanently blank — no message, no
     way forward but reloading and hoping. `container` can be the whole
     #screen or a smaller region (pick.html's #pick-list, so the rest of
     that page's chrome stays put); `onRetry` re-runs the same load. */
  function renderLoadError(container, message, onRetry) {
    container.innerHTML = `
      <p class="body-copy" style="text-align:center">${escapeHtml(message)}</p>
      <div class="actions" style="margin-top:16px">
        <button type="button" class="btn-primary" id="load-retry-btn">Try again</button>
      </div>`;
    document.getElementById("load-retry-btn").addEventListener("click", onRetry);
  }

  /* One quiet line while those same screens wait on the network. It only
     appears if the wait passes 400ms, so a fast load never flickers. The
     screen's own render (or renderLoadError) replaces it; call the returned
     function first so a late timer can't put it back. */
  function showLoading(container, message) {
    const timer = setTimeout(() => {
      container.innerHTML = `<p class="body-copy loading-line" role="status">${escapeHtml(message)}</p>`;
    }, 400);
    return () => clearTimeout(timer);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));
  }

  function randomId() {
    if (global.crypto && global.crypto.randomUUID) {
      return global.crypto.randomUUID();
    }
    // Fallback for older mobile browsers without crypto.randomUUID.
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  /* ── surviving Safari's storage wipe ──
     Safari deletes localStorage after 7 days of browser use without a visit
     to the site — one skipped week of a weekly app can do it — which used
     to send a family back to the start with a new session id and no
     question history. Every save also sends the state to
     /api/remember-state, which hands it back as a cookie set by the server
     (Safari doesn't cap those; see that file). When localStorage comes back
     empty, load() restores from the cookie. localStorage stays the source
     of truth; the cookie is only ever a backup. */
  const BACKUP_COOKIE = "cfc_state";
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function readStateCookie(name) {
    try {
      const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      if (!m) return null;
      const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const state = JSON.parse(new TextDecoder().decode(bytes));
      return state && typeof state === "object" && UUID.test(state.sessionId || "") ? state : null;
    } catch (e) {
      return null; // missing, cut short, or not ours: start fresh as before
    }
  }

  const readBackup = () => readStateCookie(BACKUP_COOKIE);

  // askedQuestionIds only grows; a cookie keeps each id once (its most recent
  // ask) so years of use still fit. Every reader either checks membership or
  // takes the last 3, which this keeps.
  function compactState(state) {
    const ids = state.askedQuestionIds || [];
    return Object.assign({}, state, { askedQuestionIds: ids.filter((id, i) => ids.lastIndexOf(id) === i) });
  }

  // Fire-and-forget: a failed backup just means the previous one stays.
  // keepalive lets it finish even though most saves are followed at once
  // by a page change. Nothing is backed up until there's a name, since
  // there's nothing worth restoring before then.
  function backUp(state) {
    if (!state.name || !UUID.test(state.sessionId || "")) return;
    try {
      fetch("/api/remember-state", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(compactState(state)),
        keepalive: true,
      }).catch(() => {});
    } catch (e) {}
  }

  function clearBackup() {
    document.cookie = `${BACKUP_COOKIE}=; Path=/app; Max-Age=0; SameSite=Lax; Secure`;
  }

  function load() {
    let state = null;
    try {
      state = JSON.parse(localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      state = null;
    }
    if (!state || typeof state !== "object") {
      state = readBackup();
      if (state) {
        save(state); // back into localStorage, and refresh the cookie's expiry
      } else {
        state = {};
      }
    }
    if (!state.sessionId) {
      state.sessionId = randomId();
      save(state);
    }
    return state;
  }

  function save(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* private browsing / storage disabled — onboarding still works
         within a single page-load, it just won't persist across screens */
    }
    backUp(state);
    return state;
  }

  function patch(partial) {
    const state = Object.assign(load(), partial);
    return save(state);
  }

  /* Redirects to `fallback` if `test(state)` fails, otherwise returns the
     state. Use at the top of a screen that depends on an earlier one
     having been completed, so a deep link can't strand someone on a
     screen with nothing to show. */
  function requireStep(test, fallback) {
    const state = load();
    if (!test(state)) {
      location.replace(fallback);
      return null;
    }
    return state;
  }

  /* Same idea as requireStep, but walks the whole onboarding chain, so a
     screen past onboarding always bounces to the earliest incomplete
     step rather than a generic fallback. */
  function requireOnboarding() {
    const state = load();
    if (!(state.name && state.ageBand)) return void location.replace("details.html");
    return state;
  }

  /* The full chain through the one-time commitment moment: where should
     someone land next, given what they've already done? Used so editing
     your details from check/pick/confirm returns you to wherever you'd
     actually gotten to, instead of re-running the whole sequence — and
     so a page can guard itself by checking "is this actually my step." */
  // Onboarding is just details, then the pick (KO, 2026-11-03): the episode 5
  // gate became a line on the details screen, and the three-question check is
  // offered after a night instead of before the first one.
  function resumeUrl(state) {
    if (!(state.name && state.ageBand)) return "details.html";
    if (!state.weeklyPick) return "pick.html";
    return "complete.html";
  }

  /* ── question bank access ──
     The bank itself (all 165 questions, fully tagged) is proprietary and
     lives only in Netlify Blobs, read by two Functions under
     netlify/functions/ — never as a static file the browser can fetch
     wholesale. Each endpoint hands back only the fields the calling
     screen renders: candidates get text + tag, a confirmed pick's
     questions get the seed/prep too, and questions-by-ids caps how many
     ids it'll answer in one call so it can't be turned into a bulk dump
     of the bank. These two calls are the entire surface the front-end
     has onto the data — nothing here ever holds the full bank. */

  // 15s is generous for a Netlify Function cold start, but still bounded —
  // without this, a stalled (not failed, just silent) connection left a
  // caller `await`-ing forever, with nothing else here to catch that: an
  // outright network error rejects on its own, but a hang never does.
  const POST_TIMEOUT_MS = 15000;

  async function postJSON(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        // The status and Retry-After ride along so failureReason() can say
        // what actually went wrong.
        const err = new Error(`${path} → ${res.status}`);
        err.status = res.status;
        err.retryAfter = Number(res.headers.get("retry-after")) || 0;
        throw err;
      }
      return await res.json();
    } catch (e) {
      if (e.name === "AbortError") throw new Error(`${path} → timed out after ${POST_TIMEOUT_MS}ms`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /* One sentence on why a request failed, for every error message in the
     app. Every failure used to say "check your connection," including a
     rate limit (429), where retrying only uses up more of the network's
     shared budget. That's exactly what a group on one Wi-Fi would hit, a
     school PD session for instance, and the message sent them the wrong
     way. `now` is only there for tests. */
  function failureReason(e, now = new Date()) {
    const status = e && e.status;
    if (status === 429) {
      const seconds = e.retryAfter > 0 ? e.retryAfter : 0;
      let when = "later today or tomorrow";
      if (seconds) {
        const resets = new Date(now.getTime() + seconds * 1000);
        const day = resets.toDateString() === now.toDateString() ? "today" : "tomorrow";
        when = `${day} at ${resets.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
      }
      return `This network has reached the app's daily limit, which everyone on it shares. It resets ${when}, or switching networks (Wi-Fi to mobile data, say) should work now.`;
    }
    if (status >= 500) return "Something went wrong on the server. Try again in a minute.";
    if (status >= 400) return "Something about that request didn't work. Reloading the page usually fixes it.";
    return "Check your connection and try again."; // offline, or timed out
  }

  /* Three candidates for the weekly pick (spec §3b), sampled server-side:
     one guaranteed Math question, one guaranteed General-or-Both, a
     third from whatever's left in the age-matched Raw/Found pool.
     Already-asked questions are excluded until the pool would come up
     short. */
  function fetchWeeklyCandidates(state) {
    return postJSON("/api/weekly-candidates", {
      ageBand: state.ageBand,
      askedQuestionIds: state.askedQuestionIds || [],
      firstPickAt: state.firstPickAt,
    });
  }

  /* Full fields for a specific, already-confirmed set of question ids —
     used for the "you're set" summary, editing an active pick, and
     later the nightly loop. Never for browsing the bank at large. */
  function fetchQuestionsByIds(ids) {
    if (!ids.length) return Promise.resolve([]);
    return postJSON("/api/questions-by-ids", { ids });
  }

  /* One replacement candidate for the weekly pick's "swap one" allowance
     — same age-matched Raw/Found pool, excluding both already-asked
     questions and whatever's currently on the table (so the replacement
     can't just be one of the other two). */
  function fetchReplacementCandidate(state, excludeIds) {
    return postJSON("/api/weekly-candidates", {
      ageBand: state.ageBand,
      askedQuestionIds: state.askedQuestionIds || [],
      firstPickAt: state.firstPickAt,
      excludeIds,
      count: 1,
    }).then((r) => r[0] || null);
  }

  /* Records a confirmed weekly pick to the founder's spreadsheet (spec
     §2/§3e's "lightweight backend"). `questions` is the ranked array of
     full question objects (id, text, domain, bigIdea/category) the pick
     screen already has in hand. `isEdit` says whether this is changing
     an already-confirmed pick rather than setting one fresh — without
     it, an edited row and an original one look identical in the sheet.
     A family's local state is already saved by the time this is called,
     so a failure here doesn't cost them their pick locally — but it does
     mean the founder's copy never arrives, so this now rejects instead of
     swallowing the error, and the caller shows it rather than plowing on
     as if it succeeded. */
  function submitPick(state, questions, isEdit) {
    return postJSON("/api/submit-pick", {
      sessionId: state.sessionId,
      name: state.name,
      email: state.email,
      ageBand: state.ageBand,
      checkAnswers: state.checkAnswers,
      questions,
      isEdit: Boolean(isEdit),
    });
  }

  /* ── the nightly loop ──
     Two records of "asked," for two jobs:
     - askedQuestionIds: every question ever asked, across all weeks. Only
       the sampler uses it, to avoid repeats until an age band's pool runs
       out (47 Raw/Found questions for ages 3–4, so about 15 weeks).
     - weeklyPick.askedIds: which of *this* pick's questions were asked, in
       the order they were asked. Everything about the current week reads
       this one.
     Before, the week was read from the all-time list, which went wrong
     once a pool ran out and the sampler re-offered an old question (it
     counted as asked the moment it was picked), and a mid-week edit reset a
     separate counter, so a finished week still looked unfinished. */
  function weekAskedIds(state) {
    const pick = state.weeklyPick;
    if (!pick) return [];
    if (Array.isArray(pick.askedIds)) return pick.askedIds;
    // A pick saved before askedIds existed: this week's ids in the all-time
    // list, in the order they were asked.
    const all = state.askedQuestionIds || [];
    return all.filter((id, i) => pick.questionIds.includes(id) && all.lastIndexOf(id) === i);
  }

  function isWeekDone(state) {
    const asked = new Set(weekAskedIds(state));
    return Boolean(state.weeklyPick) && state.weeklyPick.questionIds.every((id) => asked.has(id));
  }

  /* One question, in ranked order, per session (spec §3c). "Which one is
     next" is always computed the same way — the first of the week's three
     not yet asked this week — so the calendar buttons, the open screen and
     the summary screen can never disagree with each other. */
  function nextQuestion(state, questions) {
    const asked = new Set(weekAskedIds(state));
    const idx = questions.findIndex((q) => !asked.has(q.id));
    return idx === -1 ? null : { question: questions[idx], index: idx };
  }

  /* The one write circle-back triggers: the question actually got asked, so
     it's crossed off this week and excluded from future weeks' sampling. */
  function markQuestionAsked(state, questionId) {
    const weekAsked = weekAskedIds(state);
    const changes = {
      askedQuestionIds: (state.askedQuestionIds || []).concat(questionId),
      weeklyPick: Object.assign({}, state.weeklyPick, {
        askedIds: weekAsked.includes(questionId) ? weekAsked : weekAsked.concat(questionId),
      }),
    };
    // A family that confirmed its first pick before firstPickAt existed:
    // the first question it asks fixes its start date to that pick.
    const first = firstPickAtFor(state, state.weeklyPick && state.weeklyPick.pickedAt);
    if (first && !state.firstPickAt) changes.firstPickAt = first;
    return patch(changes);
  }

  /* ── candidates not yet confirmed ──
     A fresh sample used to live only on the pick screen, so reloading it,
     or leaving and coming back, drew three new candidates: a full reroll,
     when the spec allows one swap. Until the pick is confirmed, the three
     candidates (in their current order) and whether the swap was used are
     saved here, and the pick screen re-shows them. Confirming clears it;
     so does changing the age band, since they were drawn for the old one. */
  function pendingPick(state) {
    const p = state.pendingPick;
    const ok = p && Array.isArray(p.questionIds) && p.questionIds.length === 3 && p.questionIds.every(Number.isInteger);
    return ok ? p : null;
  }

  function savePendingPick(questionIds, swapUsed) {
    return patch({ pendingPick: { questionIds, swapUsed: Boolean(swapUsed) } });
  }

  // details.html's save. Only a changed age band drops the pending
  // candidates; editing a name or email keeps them.
  function saveDetails({ name, email, ageBand }) {
    const before = load();
    const changes = { name, email, ageBand };
    if (before.ageBand && before.ageBand !== ageBand) changes.pendingPick = null;
    return patch(changes);
  }

  /* When this family's first two weeks began: its first confirmed pick.
     The sampler offers only low-stakes questions until two weeks after
     this date. Returns the saved date if there is one; otherwise `fallback`
     (default: now) for a family that has asked nothing yet; otherwise
     nothing, which marks a family already mid-use before this existed, so
     it gets no restriction. */
  function firstPickAtFor(state, fallback) {
    if (state.firstPickAt) return state.firstPickAt;
    if ((state.askedQuestionIds || []).length) return undefined;
    return fallback || new Date().toISOString();
  }

  /* The weeklyPick record pick.html saves. A fresh pick starts with nothing
     asked; editing a week in progress (reordering, or swapping a question
     not yet asked) keeps what's already been asked.
     swapUsed: the spec's one swap is per week, so it's saved with the pick.
     Before, it lived only on the pick screen and came back every time the
     screen was reopened. `swappedNow` is whether this visit used it. */
  function buildWeeklyPick(state, questionIds, isEdit, swappedNow) {
    const priorSwap = Boolean(isEdit && state.weeklyPick && state.weeklyPick.swapUsed);
    return {
      questionIds,
      askedIds: isEdit ? weekAskedIds(state).filter((id) => questionIds.includes(id)) : [],
      swapUsed: priorSwap || Boolean(swappedNow),
      pickedAt: new Date().toISOString(),
    };
  }

  /* In-progress state for the current question, between the open screen
     and circle-back — sessionStorage, not localStorage: it's scratch for
     tonight's single pass through the loop, not something that should
     outlive the tab or follow the family into next week. */
  const SESSION_KEY = "cfc_current_question";
  function saveCurrentQuestion(data) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
    } catch (e) {}
  }
  function loadCurrentQuestion() {
    try {
      return JSON.parse(sessionStorage.getItem(SESSION_KEY)) || null;
    } catch (e) {
      return null;
    }
  }

  /* ── quiet "start over" affordance ──
     Only called on details.html (see the call site at the bottom of this
     file) — a destructive control has no business sitting top-right on the
     question or circle-back screens, mid-conversation with a kid. Appended
     as a sibling of .screen, not a child, since details.html doesn't
     replace #screen's innerHTML the way open/question/reveal/complete do.
     Hidden entirely when there's nothing saved yet, since a fresh visitor
     has nothing to reset. A real confirm() gates it: unlike an
     in-progress, unsaved pick reorder, this actually destroys something —
     name, age band, the weekly pick, the whole cross-week asked-question
     history. */
  function wireResetLink() {
    let hasState;
    try {
      hasState = Boolean(localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      hasState = false; // storage disabled/private browsing — nothing to reset anyway
    }
    if (!hasState || !document.body || document.getElementById("cfc-reset-link")) return;

    const link = document.createElement("button");
    link.id = "cfc-reset-link";
    link.type = "button";
    link.className = "cfc-reset-link";
    link.textContent = "Reset";
    link.title = "Clear all local progress and start over";
    link.setAttribute("aria-label", "Reset all local progress and start over");
    link.addEventListener("click", () => {
      const ok = confirm(
        "Reset everything and start over?\n\nThis clears your name, age, weekly pick, and question history on this device. It can't be undone."
      );
      if (!ok) return;
      try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(UNSENT_KEY);
        localStorage.removeItem(LEFT_KEY);
        localStorage.removeItem(ARRIVAL_KEY);
        sessionStorage.removeItem(SESSION_KEY);
      } catch (e) {}
      clearBackup(); // or index.html would just restore everything from it
      location.href = "index.html";
    });
    document.body.appendChild(link);
  }

  /* Circle-back submissions (spec §3d) go to their own sheet tab — same
     spreadsheet as the pick confirmations, different shape of row. This is
     the one write that actually crosses a question off (see
     markQuestionAsked, called by the caller before this), so a swallowed
     failure here used to mean "done." screen with nothing actually saved —
     this now rejects instead, and the caller shows that rather than
     silently moving on.
     The question is crossed off before this call because the family did ask
     it, whatever the network does next. So the answer is kept on the device
     until it's delivered: if the save fails and they leave, the next app
     screen they open sends it (resendUnsentCircleBacks). The screen promises
     "your answer isn't lost," and before this a closed tab lost it. Keyed by
     pick and question, so "Try again" with an edited note replaces the copy
     rather than sending both. */
  const UNSENT_KEY = "cfc_unsent_circlebacks";
  function readUnsent() {
    try {
      const items = JSON.parse(localStorage.getItem(UNSENT_KEY));
      return items && typeof items === "object" && !Array.isArray(items) ? items : {};
    } catch (e) {
      return {};
    }
  }
  function writeUnsent(items) {
    try {
      if (Object.keys(items).length) localStorage.setItem(UNSENT_KEY, JSON.stringify(items));
      else localStorage.removeItem(UNSENT_KEY);
    } catch (e) {}
  }
  function forgetUnsent(key) {
    const items = readUnsent();
    delete items[key];
    writeUnsent(items);
  }

  function submitCircleBack(state, payload) {
    const body = {
      sessionId: state.sessionId,
      name: state.name,
      email: state.email,
      ageBand: state.ageBand,
      ...payload,
    };
    const key = `${state.weeklyPick && state.weeklyPick.pickedAt}:${payload.question && payload.question.id}`;
    writeUnsent(Object.assign(readUnsent(), { [key]: body }));
    return postJSON("/api/submit-circleback", body).then((result) => {
      forgetUnsent(key);
      return result;
    });
  }

  // Nothing is waiting almost every time, and then this makes no request. A
  // refusal that a retry can't fix (400) is dropped, since it would otherwise
  // retry forever; a rate limit, server error or lost connection stays for
  // the next screen. While a pass is running, another caller (the move, below)
  // waits on it instead of sending the same notes twice.
  let resending = null;
  function resendUnsentCircleBacks() {
    if (resending) return resending;
    const sends = Object.entries(readUnsent()).map(([key, body]) =>
      postJSON("/api/submit-circleback", body)
        .then(() => forgetUnsent(key))
        .catch((e) => {
          console.error("resending a circle-back failed:", e);
          if (e.status === 400) forgetUnsent(key);
        })
    );
    resending = Promise.all(sends).then(() => {
      resending = null;
    });
    return resending;
  }

  /* Fires once, when a week's three are all asked: the final pick order
     next to the order they were actually asked in. Every edit already
     gets its own row in Sheet1 (spec — this doesn't replace that trail),
     but this is the single row that answers "what actually happened,"
     without reconstructing it from scattered edits — a mismatch here is
     the signal for a question someone kept avoiding. Guarded by
     weekSummarySentFor so revisiting the "all caught up" screen doesn't
     write it twice for the same pick. */
  function maybeSubmitWeekSummary(state, questions) {
    const pickedAt = state.weeklyPick?.pickedAt;
    if (!pickedAt || state.weekSummarySentFor === pickedAt) return state;

    const byId = new Map(questions.map((q) => [q.id, q]));
    // This week's three, in the order they were actually asked.
    const askedOrder = weekAskedIds(state).map((id) => byId.get(id)).filter(Boolean);
    const finalOrder = state.weeklyPick.questionIds.map((id) => byId.get(id)).filter(Boolean);

    // Only marked sent once the write actually succeeds — this fires from
    // a couple of read-only screens (open/complete) with nothing the user
    // is waiting on here, so there's no UI to put an error in. Leaving
    // weekSummarySentFor unset on failure means the next time either
    // screen loads, this just tries again instead of the row being
    // silently skipped forever.
    postJSON("/api/submit-weeksummary", {
      sessionId: state.sessionId,
      name: state.name,
      email: state.email,
      ageBand: state.ageBand,
      finalOrder,
      askedOrder,
    })
      .then(() => patch({ weekSummarySentFor: pickedAt }))
      .catch((e) => console.error("submitWeekSummary failed, will retry on next load:", e));

    return state;
  }

  /* ── calendar reminders ──
     No push/email service, no permission prompt — a real Google Calendar
     prefill link plus an .ics download for Apple Calendar, the same
     pair used for "remind me tonight" and now "when should next week
     start." Shared here so both call sites build the exact same way. */
  function pad(n) {
    return String(n).padStart(2, "0");
  }
  function toStampDate(date) {
    return (
      date.getUTCFullYear() +
      pad(date.getUTCMonth() + 1) +
      pad(date.getUTCDate()) +
      "T" +
      pad(date.getUTCHours()) +
      pad(date.getUTCMinutes()) +
      pad(date.getUTCSeconds()) +
      "Z"
    );
  }

  function nextEventStart() {
    const now = new Date();
    const start = new Date(now);
    start.setHours(19, 0, 0, 0); // 7pm local — a default, editable in either calendar app
    if (start <= now) start.setDate(start.getDate() + 1);
    return start;
  }

  /* "Anytime after 12pm Sunday" (current working default for when a new
     week should start) — the coming Sunday at noon, or the Sunday after
     if it's already past noon today and today happens to be Sunday. */
  function nextSundayNoon() {
    const now = new Date();
    const start = new Date(now);
    start.setHours(12, 0, 0, 0);
    let daysUntilSunday = (7 - start.getDay()) % 7;
    if (daysUntilSunday === 0 && start <= now) daysUntilSunday = 7;
    start.setDate(start.getDate() + daysUntilSunday);
    return start;
  }

  function wireCalendarButtons(gcalEl, icsBtnEl, { title, description, url, start, durationMinutes = 15, uid }) {
    const end = new Date(start.getTime() + durationMinutes * 60 * 1000);

    if (gcalEl) {
      const gcal = new URL("https://calendar.google.com/calendar/render");
      gcal.searchParams.set("action", "TEMPLATE");
      gcal.searchParams.set("text", title);
      gcal.searchParams.set("dates", `${toStampDate(start)}/${toStampDate(end)}`);
      gcal.searchParams.set("details", description);
      gcalEl.href = gcal.toString();
    }

    if (icsBtnEl) {
      icsBtnEl.addEventListener("click", () => {
        const esc = (s) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");
        const ics = [
          "BEGIN:VCALENDAR",
          "VERSION:2.0",
          "PRODID:-//Conditions for Curiosity//App//EN",
          "BEGIN:VEVENT",
          `UID:${uid}`,
          `DTSTAMP:${toStampDate(new Date())}`,
          `DTSTART:${toStampDate(start)}`,
          `DTEND:${toStampDate(end)}`,
          `SUMMARY:${esc(title)}`,
          `DESCRIPTION:${esc(description)}`,
          `URL:${url}`,
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          "DESCRIPTION:Reminder",
          "TRIGGER:-PT0M",
          "END:VALARM",
          "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n");

        const blob = new Blob([ics], { type: "text/calendar" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "conditions-for-curiosity-reminder.ics";
        link.click();
        URL.revokeObjectURL(link.href);
      });
    }
  }

  /* ── moving to the new address ──
     Saved progress belongs to one web address, so a family using the old one
     would look brand new at the new one. Instead of redirecting the old app,
     it shows a note with a "Move my progress" button. The tap posts the
     progress to the new address (/api/move-progress), which hands it back as
     a short-lived cookie; acceptMovedProgress() takes it from there. It
     travels in the body of the request, never in a web address, and the old
     copy stays where it is. */
  const OLD_ORIGIN = "https://conditionsforcuriosity.netlify.app";
  const NEW_ORIGIN = "https://www.conditionsforcuriosity.com";
  const MOVED_COOKIE = "cfc_moved"; // set by move-progress.mjs
  const LEFT_KEY = "cfc_left_for_new_address"; // old address: they tapped Move
  const ARRIVAL_KEY = "cfc_arrival"; // new address: what to tell them
  const MAX_MOVE_BYTES = 2800; // the same cap as move-progress.mjs

  const onOldAddress = () => location.origin === OLD_ORIGIN;
  const onNewAddress = () => location.origin === NEW_ORIGIN;

  // Opened from a home-screen icon. Its saved data can be separate from the
  // browser's, and the move isn't tested there yet, so it offers nothing.
  function isInstalledApp() {
    return Boolean(
      (global.navigator && global.navigator.standalone) ||
        (global.matchMedia && global.matchMedia("(display-mode: standalone)").matches)
    );
  }

  function readItem(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function readStored() {
    try {
      return JSON.parse(readItem(STORAGE_KEY));
    } catch (e) {
      return null;
    }
  }

  /* A setup already at this address wins, whether it's in localStorage or only
     in the backup cookie. That's why the moved copy arrives under its own
     cookie name: it can't overwrite either one before this has looked. A
     blank visit (a session id and no name) doesn't count as a setup. */
  function acceptMovedProgress() {
    if (!(document.cookie || "").includes(`${MOVED_COOKIE}=`)) return;
    const moved = readStateCookie(MOVED_COOKIE);
    document.cookie = `${MOVED_COOKIE}=; Path=/app; Max-Age=0; SameSite=Lax; Secure`;
    if (!moved || !moved.name) return; // damaged or empty: drop it
    const named = (s) => (s && s.name ? s : null);
    const existing = named(readStored()) || named(readBackup());
    save(existing || moved);
    try {
      // The same session id means this family already moved and tapped again.
      localStorage.setItem(ARRIVAL_KEY, existing && existing.sessionId !== moved.sessionId ? "kept" : "moved");
    } catch (e) {}
  }

  /* Sends any waiting notes from here first: they stay at this address, so
     leaving with one unsent would strand it. Resolves to "" once the form is
     on its way, or to a sentence saying why it didn't go. */
  async function moveProgress() {
    await resendUnsentCircleBacks();
    if (Object.keys(readUnsent()).length) {
      return "A note from one of your nights hasn't reached us yet, so nothing was moved. Try again later. You can keep using the app here.";
    }
    const state = load();
    if (!state.name) return "There's no saved progress here to move.";
    const json = JSON.stringify(compactState(state));
    if (new TextEncoder().encode(json).length > MAX_MOVE_BYTES) {
      return "Your progress is too big to move this way. Keep using the app here, and email conditionsforcuriosity@gmail.com so I can help.";
    }
    try {
      localStorage.setItem(LEFT_KEY, "1");
    } catch (e) {}
    const form = document.createElement("form");
    form.method = "POST";
    form.action = `${NEW_ORIGIN}/api/move-progress`;
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = "state";
    field.value = json;
    form.appendChild(field);
    document.body.appendChild(form);
    form.submit();
    return "";
  }

  // The button, and its one line saying why nothing moved.
  function wireMoveButton(button, errorEl) {
    const label = button.textContent;
    const ready = () => {
      button.disabled = false;
      button.textContent = label;
    };
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Moving…";
      errorEl.hidden = true;
      const problem = await moveProgress();
      if (!problem) return; // the browser is leaving for the new address
      ready();
      errorEl.textContent = problem;
      errorEl.hidden = false;
    });
    // Coming back with the Back button can restore the page mid-"Moving…".
    if (global.addEventListener) global.addEventListener("pageshow", ready);
  }

  /* Which note, if any, belongs on a resting screen right now. */
  function moveNoteKind() {
    if (isInstalledApp()) return null;
    if (onOldAddress()) {
      if (!load().name) return "newAddress";
      return readItem(LEFT_KEY) ? "left" : "offer";
    }
    if (onNewAddress()) {
      const arrival = readItem(ARRIVAL_KEY);
      if (arrival) return arrival === "kept" ? "kept" : "moved";
      if (!load().name && /details\.html$/.test(location.pathname)) return "bring";
    }
    return null;
  }

  const NEW_APP = `${NEW_ORIGIN}/app/`;
  const MOVE_NOTES = {
    offer: `<p><strong>We have a new address.</strong> Tap to take your progress with you.</p>
      <button type="button" class="btn-primary" data-move>Move my progress</button>`,
    left: `<p><strong>You tapped to move to our new address.</strong> Nights you log here won't show up there.</p>
      <a class="btn-primary" href="${NEW_APP}">Open the new app</a>
      <button type="button" class="link-secondary" data-move>Didn't work? Try moving again</button>`,
    newAddress: `<p><strong>We have a new address.</strong></p>
      <a class="link-secondary" href="${NEW_APP}">Open the new app</a>`,
    moved: `<p role="status"><strong>Your progress is here.</strong> Our new address is www.conditionsforcuriosity.com/app. Save it and use it from now on.</p>
      <button type="button" class="link-secondary" data-dismiss>Got it</button>`,
    kept: `<p role="status"><strong>This browser already had a setup here, so we kept it.</strong> The progress from the old address wasn't added. Use this address from now on.</p>
      <button type="button" class="link-secondary" data-dismiss>Got it</button>`,
    bring: `<p>Used the app before?</p>
      <a class="link-secondary" href="${OLD_ORIGIN}/app/move.html">Bring your progress</a>`,
  };

  // Added above the screen, not inside it: several screens replace their own
  // contents after loading.
  function showMoveNote({ onlyAfterMove = false } = {}) {
    if (!document.body || document.getElementById("cfc-move-note")) return;
    const kind = moveNoteKind();
    if (!kind || (onlyAfterMove && kind !== "left")) return;
    const note = document.createElement("aside");
    note.id = "cfc-move-note";
    note.className = "move-note";
    note.innerHTML = `${MOVE_NOTES[kind]}<p class="inline-error" role="alert" hidden></p>`;
    document.body.insertBefore(note, document.body.firstChild);
    const move = note.querySelector("[data-move]");
    if (move) wireMoveButton(move, note.querySelector(".inline-error"));
    const dismiss = note.querySelector("[data-dismiss]");
    if (dismiss) {
      dismiss.addEventListener("click", () => {
        try {
          localStorage.removeItem(ARRIVAL_KEY);
        } catch (e) {}
        note.remove();
      });
    }
  }

  global.CFC = {
    escapeHtml,
    renderLoadError,
    showLoading,
    failureReason,
    load,
    save,
    patch,
    requireStep,
    requireOnboarding,
    resumeUrl,
    fetchWeeklyCandidates,
    fetchQuestionsByIds,
    fetchReplacementCandidate,
    submitPick,
    nextQuestion,
    weekAskedIds,
    isWeekDone,
    markQuestionAsked,
    firstPickAtFor,
    buildWeeklyPick,
    pendingPick,
    savePendingPick,
    saveDetails,
    saveCurrentQuestion,
    loadCurrentQuestion,
    submitCircleBack,
    maybeSubmitWeekSummary,
    nextEventStart,
    nextSundayNoon,
    wireCalendarButtons,
    moveNoteKind,
    showMoveNote,
    moveProgress,
    wireMoveButton,
    onOldAddress,
    isInstalledApp,
  };

  // First, so every screen sees the moved progress.
  acceptMovedProgress();

  // Scoped to details.html only — see wireResetLink above for why. Checked
  // by pathname rather than a per-screen call so every screen still just
  // loads the same app.js with nothing extra to remember.
  if (/details\.html$/.test(location.pathname)) wireResetLink();

  // Resting screens only: never on the question, answer or circle-back
  // screens, mid-conversation with a kid. open.js calls this itself.
  if (/(complete|done|pick|details)\.html$/.test(location.pathname)) showMoveNote();

  // Not on the circle-back screen itself: its own Save and "Try again" are
  // already handling whatever's there, and two sends would write two rows.
  if (!/circleback\.html$/.test(location.pathname)) resendUnsentCircleBacks();
})(window);
