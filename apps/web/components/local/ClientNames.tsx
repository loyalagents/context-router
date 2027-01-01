"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { localJson } from "@/lib/authenticated-fetch";
import { useLocalSession } from "./LocalSession";
import { localClientId, usableClientName } from "@/lib/local-client-name";

type Names = {
  codexId?: string;
  importerId?: string;
  names: Record<string, string>;
  register: (id: string) => () => void;
};
const Context = createContext<Names | null>(null);
/** Labels given to the client that loads the bundled sample: installed app, then terminal demo. */
const SAMPLE_IMPORTERS = ["Demo historical sample importer", "demo preparation"];
const displayName = (id: string, label: string, codexId?: string) =>
  id === codexId && label === "Demo agent A — writer" ? "Codex — writer" : label;
/** "Claude Code — reader" reads as "Claude Code" wherever space is tight. */
export const shortClientName = (name: string) => name.split(" — ")[0].trim() || name;

/** A cache owned by this authenticated page; never shared across sessions. */
export function ClientNamesProvider({ children }: { children: ReactNode }) {
  const demo=useLocalSession()?.capabilities.runtime?.mode==='demo';
  const [codexId,setCodexId]=useState<string>();
  useEffect(()=>{
    setCodexId(undefined);
    if(!demo)return;
    const controller=new AbortController();
    void localJson<{clientId?:string}>('/api/local/demo/codex/status',{},controller.signal).then(value=>{
      if(!controller.signal.aborted&&value.clientId&&localClientId(`local:${value.clientId}`))setCodexId(value.clientId);
    }).catch(()=>{});
    return()=>controller.abort();
  },[demo]);
  const [names, setNames] = useState<Record<string, string>>({});
  // Kept across name refreshes so sample rows do not regroup on every focus.
  const [importerId, setImporterId] = useState<string>();
  const [failed, setFailed] = useState(false);
  const state = useRef({
    consumers: new Map<string, number>(),
    requested: new Set<string>(),
    epoch: 0,
    controllers: new Set<AbortController>(),
    queued: false,
    mounted: false,
  });
  const flush = useCallback(() => {
    const s = state.current;
    if (s.queued) return;
    s.queued = true;
    // All rows registering in one render contribute to the same bounded batches.
    queueMicrotask(() => {
      s.queued = false;
      if (!s.mounted) return;
      const ids = [...s.consumers.keys()].filter((id) => !s.requested.has(id));
      for (let offset = 0; offset < ids.length; offset += 100) {
        const batch = ids.slice(offset, offset + 100),
          epoch = s.epoch;
        batch.forEach((id) => s.requested.add(id));
        const controller = new AbortController();
        s.controllers.add(controller);
        void localJson<{ items: { id: string; label: string }[] }>(
          "/api/local/mcp/labels",
          { ids: batch },
          controller.signal,
        )
          .then((data) => {
            if (controller.signal.aborted || epoch !== s.epoch || !s.mounted)
              return;
            const labels: Record<string, string> = {};
            for (const item of data.items)
              if (batch.includes(item.id) && usableClientName(item.label))
                labels[item.id] = item.label;
            if (demo) {
              const importer = data.items.find((item) => SAMPLE_IMPORTERS.includes(item.label));
              if (importer) setImporterId(importer.id);
            }
            setNames((previous) => ({ ...previous, ...labels }));
          })
          .catch(() => {
            if (!controller.signal.aborted && epoch === s.epoch && s.mounted)
              setFailed(true);
          })
          .finally(() => s.controllers.delete(controller));
      }
    });
  }, [demo]);
  const register = useCallback(
    (id: string) => {
      const consumers = state.current.consumers;
      consumers.set(id, (consumers.get(id) ?? 0) + 1);
      flush();
      // Multiple rows and filter chips may represent the same stable instance.
      return () => {
        const remaining = (consumers.get(id) ?? 0) - 1;
        if (remaining > 0) consumers.set(id, remaining);
        else consumers.delete(id);
      };
    },
    [flush],
  );
  const invalidate = useCallback(() => {
    const s = state.current;
    s.epoch++;
    s.controllers.forEach((controller) => controller.abort());
    s.controllers.clear();
    s.requested.clear();
    setNames({});
    setFailed(false);
    flush();
  }, [flush]);
  useEffect(() => {
    const s = state.current;
    s.mounted = true;
    flush();
    const channel = new BroadcastChannel("context-router.mcp-management.v1");
    channel.onmessage = invalidate;
    window.addEventListener("focus", invalidate);
    window.addEventListener("pageshow", invalidate);
    window.addEventListener("context-router.client-names", invalidate);
    return () => {
      s.mounted = false;
      s.epoch++;
      s.controllers.forEach((controller) => controller.abort());
      s.consumers.clear();
      s.requested.clear();
      channel.close();
      window.removeEventListener("focus", invalidate);
      window.removeEventListener("pageshow", invalidate);
      window.removeEventListener("context-router.client-names", invalidate);
    };
  }, [flush, invalidate]);
  return (
    <Context.Provider value={{ names, register, codexId, importerId }}>
      {failed && (
        <p role="status" className="px-10 pt-4">
          Client names unavailable; instance IDs remain visible.{" "}
          <button className="underline" onClick={invalidate}>
            Retry client names
          </button>
        </p>
      )}
      {children}
    </Context.Provider>
  );
}

/** Current plain-text name for one client; the last known name survives a refresh. */
export function useClientLabel(clientKey: string | null | undefined): string | undefined {
  const context = useContext(Context), id = localClientId(clientKey);
  const register = context?.register;
  const last = useRef<{ id: string; name: string } | null>(null);
  useEffect(() => { if (id && register) return register(id); }, [id, register]);
  const name = id ? context?.names[id] : undefined;
  if (id && usableClientName(name)) last.current = { id, name };
  return id && last.current?.id === id ? displayName(id, last.current.name, context?.codexId) : undefined;
}
export function useClientDisplayName() {
  const codexId = useContext(Context)?.codexId;
  return useCallback((id: string, label: string) => displayName(id, label, codexId), [codexId]);
}
export function useIsSampleImporter() {
  const importerId = useContext(Context)?.importerId;
  return useCallback((clientKey: string | null | undefined) => !!importerId && localClientId(clientKey) === importerId, [importerId]);
}

/** Plain text is safe inside expandable row buttons; the complete key stays accessible. */
export function ClientName({
  clientKey,
  label,
  fullId = false,
  showId = true,
}: {
  clientKey: string;
  label?: string;
  fullId?: boolean;
  showId?: boolean;
}) {
  const context = useContext(Context),
    id = localClientId(clientKey);
  const register = context?.register;
  useEffect(() => {
    if (id && register && label === undefined) return register(id);
  }, [id, register, label]);
  const name = label === undefined ? id && context?.names[id] : label;
  if (!id || !usableClientName(name))
    return (
      <bdi dir="ltr" className="[overflow-wrap:anywhere]">
        {clientKey}
      </bdi>
    );
  return (
    <span title={clientKey} className="[overflow-wrap:anywhere]">
      <bdi dir="auto">{displayName(id, name, context?.codexId)}</bdi>{" "}
      <code aria-hidden="true" hidden={!showId}>
        <bdi dir="ltr">· {id.slice(-8)}</bdi>
      </code>
      <span className={fullId ? "block text-xs font-normal" : "sr-only"}>
        {" "}
        <bdi dir="ltr">(instance {clientKey})</bdi>
      </span>
    </span>
  );
}
