import { trialPreference } from "./supervision.mjs";

const check = (ok) => {
  if (!ok) throw Error("Dashboard sharing stopped");
};

// Adapt the dashboard's live permission to the existing four-call monitor.
// No second permission, profile database or independent approval path.
export function dashboardAccess(controller) {
  const view = () => {
    const v = controller.inspectRelay();
    check(v.eligible && !v.historyGap);
    const history = v.activity.toReversed().map(({ event, id }) => ({
      type: event === "admitted" ? "read" : event,
      permission: id,
    }));
    const id = v.id ?? history[0]?.permission;
    check(history.every((e) => e.permission && e.permission === id));
    return {
      ...v,
      history,
      pendingPermission:
        v.stage === "pending" || v.stage === "review" ? v.id : undefined,
      state:
        v.stage === "idle"
          ? "locked"
          : v.stage === "review"
            ? "pending"
            : v.stage,
      revision: JSON.stringify([v.stage, v.id, history]),
    };
  };
  return {
    view,
    get revision() {
      return view().revision;
    },
    verifyHistory(_id, history) {
      check(JSON.stringify(history) === JSON.stringify(view().history));
    },
    join() {
      const peer = controller.connect();
      return {
        detach: peer.close,
        call(kind) {
          if (kind === "connect") {
            const code = peer.request();
            check(typeof code === "string" && /^[A-F0-9]{8}$/.test(code));
            return { text: code };
          }
          if (kind === "work") {
            check(peer.checkWork());
            return { error: "scope" };
          }
          check(kind === "preference");
          const release = peer.prepareRead();
          return {
            handoff(send) {
              return release((value) => {
                check(value === trialPreference);
                send(value);
              });
            },
          };
        },
      };
    },
  };
}
