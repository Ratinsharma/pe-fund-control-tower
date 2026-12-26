import { useCallback, useRef, useState } from "react";
import { record, recordEdits, type FundWorkspaceFile } from "./ledger.ts";

export interface LoggedAction {
  who: string;
  action: string;
  oldValue: string;
  newValue: string;
  update?: (ws: FundWorkspaceFile) => FundWorkspaceFile;
}

/**
 * Holds the fund file. Typing changes it at once; the next logged action, save
 * or change of user first writes an entry listing what was typed.
 */
export function useWorkspace(initial: () => FundWorkspaceFile) {
  const [ws, setWs] = useState(initial);
  const [saved, setSaved] = useState(ws);
  const current = useRef(ws);
  const logged = useRef(ws);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const put = (next: FundWorkspaceFile) => {
    current.current = next;
    setWs(next);
  };

  const edit = useCallback((update: (ws: FundWorkspaceFile) => FundWorkspaceFile) => {
    put(update(current.current));
  }, []);

  const run = useCallback((editor: string, entry?: LoggedAction): Promise<FundWorkspaceFile> => {
    const job = queue.current.then(async () => {
      for (;;) {
        const before = current.current;
        let next = await recordEdits(logged.current, before, editor);
        if (entry) {
          next = await record(entry.update?.(next) ?? next, entry.who, entry.action, entry.oldValue, entry.newValue);
        }
        // Something was typed while hashing. Start again from the newer state.
        if (current.current !== before) continue;
        logged.current = next;
        put(next);
        return next;
      }
    });
    queue.current = job.catch(() => undefined);
    return job;
  }, []);

  const replace = useCallback((next: FundWorkspaceFile) => {
    logged.current = next;
    put(next);
    setSaved(next);
  }, []);

  const markSaved = useCallback((file: FundWorkspaceFile) => setSaved(file), []);

  return { ws, unsaved: ws !== saved, edit, run, replace, markSaved };
}
