// Questions that stop the run and wait for the reader.
//
// A tool can ask the user something and *stay open* while they answer: the call's
// Promise resolves when a button is clicked or the input is submitted, and the
// agent then carries on with the answer in hand. The transcript is re-rendered
// often (a stream chunk, a tool ending, a chat switch), so the pending question
// cannot live in a DOM node — it lives here, keyed by id, and `renderAsk()`
// rebuilds the same interactive card from it every time.
//
//   const id = newAskId();
//   const answer = await requestAsk({ id, question: "…", kind: "confirm" });
//
// `answerAsk(id, value)` is what a click calls. `answerAsk(id, null)` means the
// reader dismissed it (or the run was stopped); the tool tells the model so
// instead of leaving it waiting forever.

const pending = new Map();
let seq = 0;

export function newAskId(){
  seq++;
  return "ask" + seq + "-" + Date.now().toString(36);
}

export function requestAsk(payload){
  const id = (payload && payload.id) || newAskId();
  return new Promise((resolve) => {
    const rec = { id, done: false };
    rec.resolve = (v) => {
      if (rec.done) return;
      rec.done = true;
      pending.delete(id);
      resolve(v);
    };
    pending.set(id, rec);
  });
}

export function pendingAsk(id){ return pending.get(id) || null; }

export function hasPendingAsks(){ return pending.size > 0; }

// The reader answered. Returns false when the question was already settled.
export function answerAsk(id, value){
  const rec = pending.get(id);
  if (!rec) return false;
  rec.resolve(value);
  return true;
}

// The run was stopped, or the machine is going away: settle every open question
// with null so no tool call is left waiting on a promise that can never resolve.
export function cancelAsks(){
  const ids = [...pending.keys()];
  for (const id of ids) {
    const rec = pending.get(id);
    if (rec) rec.resolve(null);
  }
  return ids.length;
}

// The DOM for one question, built from the display record the tool produced.
// `deps.onAnswer(id, value)` records the answer on that same display object and
// resolves the promise; the card then repaints itself in place (never a full
// transcript re-render — this card is often inside the turn that is streaming).
//
//   renderAsk(display, { mk, onAnswer }) -> element
export function renderAsk(display, deps){
  const mk = deps.mk;
  const d = display || {};
  const id = d.id || "";
  const box = mk("div", "askCard");
  if (id) box.dataset.askId = id;

  function paint(){
    box.innerHTML = "";
    const hasAnswer = d.answer !== undefined && d.answer !== null;
    const live = pendingAsk(id);
    const done = hasAnswer || !live;
    const kind = d.kind || (Array.isArray(d.options) && d.options.length ? "choice" : "input");
    box.classList.toggle("done", !!done);

    const head = mk("div", "askHead");
    head.appendChild(mk("span", "askWho", "LapseAI asks"));
    if (d.secret) head.appendChild(mk("span", "askSecretTag", "private"));
    box.appendChild(head);
    box.appendChild(mk("div", "askQ", String(d.question || "")));
    if (d.detail) box.appendChild(mk("div", "askDetail", String(d.detail)));

    if (done) {
      const row = mk("div", "askDone");
      if (!hasAnswer) row.appendChild(mk("span", "askVal none", "no answer — the run was stopped"));
      else if (d.secret) row.appendChild(mk("span", "askVal", "•••••••• (given, not shown again)"));
      else row.appendChild(mk("span", "askVal", String(d.answer)));
      box.appendChild(row);
      return;
    }

    const settle = (v) => {
      if (!deps.onAnswer) return;
      if (deps.onAnswer(id, v) === false) return;
      // Remember it on this card's own record too: at this instant the tool has
      // not returned yet, so the transcript's copy of the display is still bare.
      d.answer = v == null ? null : String(v);
      paint();
    };

    if (kind === "confirm") {
      const row = mk("div", "askRow");
      const yes = mk("button", "dtBtn primary", d.okLabel || "Yes, go ahead");
      const no = mk("button", "dtBtn", d.cancelLabel || "No");
      yes.addEventListener("click", () => settle("yes"));
      no.addEventListener("click", () => settle("no"));
      row.appendChild(yes); row.appendChild(no);
      box.appendChild(row);
    } else if (kind === "choice" && Array.isArray(d.options) && d.options.length) {
      const row = mk("div", "askRow");
      d.options.forEach((o) => {
        const label = typeof o === "string" ? o : String((o && (o.label || o.value)) || "");
        const value = typeof o === "string" ? o : String((o && (o.value != null ? o.value : o.label)) || "");
        const b = mk("button", "askChoice", label);
        b.addEventListener("click", () => settle(value));
        row.appendChild(b);
      });
      box.appendChild(row);
    }

    const inputRow = mk("div", "askInputRow");
    const input = mk("input", "askInput");
    input.type = d.secret ? "password" : "text";
    input.placeholder = d.placeholder || (kind === "confirm" ? "or type something else…" : "type your answer…");
    input.autocomplete = "off";
    input.spellcheck = false;
    const go = mk("button", "dtBtn primary", "Send");
    const submit = () => {
      const v = String(input.value || "").trim();
      if (!v) { input.focus(); return; }
      settle(v);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); submit(); }
      e.stopPropagation();
    });
    go.addEventListener("click", submit);
    inputRow.appendChild(input); inputRow.appendChild(go);
    box.appendChild(inputRow);
    setTimeout(() => { try { input.focus(); } catch(e){} }, 40);
  }

  paint();
  return box;
}
