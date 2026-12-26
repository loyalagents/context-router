import { guard } from "./guard.mjs";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
const previous = {};
async function beforePinned(run) {
  check(
    offline === true &&
      permission === "inspect" &&
      mode === "create" &&
      test.pinned === true &&
      test.canary === subscription &&
      run.conversation instanceof PinnedConversation,
  );
  check(
    run.index === (previous.done ? 1 : 0) &&
      previous.session !== run.conversation.sessionId,
  );
  check(!previous.guest || previous.guest !== run.guest);
  if (run.index === 1)
    check(
      previous.grant === auth.grantId &&
        previous.credential ===
          createHash("sha256").update(auth.token).digest("hex") &&
        previous.local !==
          createHash("sha256")
            .update(run.secrets[run.secrets.length - 3])
            .digest("hex"),
    );
  previous.credential = createHash("sha256").update(auth.token).digest("hex");
  previous.local = createHash("sha256")
    .update(run.secrets[run.secrets.length - 3])
    .digest("hex");
  previous.session = run.conversation.sessionId;
  previous.guest = run.guest;
  previous.grant = auth.grantId;
  const port = Number(new URL(run.relay.origin).port);
  const abort = () => {
    run.invalid = true;
    fail();
  };
  const stop = await guard([19443, port], abort);
  let arrivals = 0,
    listed = false;
  const listener = ({ request: r }) => {
    if (r.socket.localPort !== port) return;
    if (
      !listed ||
      run.ending ||
      run.conversation.phase !== "send" ||
      ++arrivals > (run.probe ? 1 : 5)
    )
      abort();
  };
  subscribe("http.server.request.start", listener);
  const observe = run.conversation.observe.bind(run.conversation);
  run.conversation.observe = (e, w) => {
    const result = observe(e, w);
    if (result === "connected") {
      check(
        !listed &&
          arrivals === 0 &&
          fixture.arrivals() === (run.probe ? 5 : 0) &&
          run.conversation.history.length === 0 &&
          w.bound,
      );
      listed = true;
      emit(
        "receipt",
        run.probe
          ? "Clean pinned listing before revoke"
          : "Pinned listing before question",
      );
    }
    return result;
  };
  run.endGuard = async () => {
    unsubscribe("http.server.request.start", listener);
    try {
      await stop();
    } finally {
      if (run.probe && run.conversation.terminal)
        emit("receipt", "Matching terminal during shutdown");
      if (run.exited && !parentLost)
        checkRetainedHostFiles(
          run.guest,
          [
            ...run.secrets,
            test.preference,
            test.work,
            CHECK,
            "Synthetic C7b persona prefers",
            "Blue Lantern",
            "Work context was denied.",
            "Checking preferences.",
            "was denied.",
          ],
          true,
        );
    }
    const expected = run.probe ? 1 : 5;
    check(
      run.exited &&
        !parentLost &&
        !run.invalid &&
        run.relay.receipt.latched &&
        listed &&
        arrivals === expected &&
        run.relay.receipt.upstreamSends === expected &&
        (!run.probe || run.confirmDenial),
    );
    previous.done = true;
    emit(
      "receipt",
      run.probe
        ? "Clean guest stopped after 401"
        : "Chat guest stopped before fresh check",
    );
  };
}
