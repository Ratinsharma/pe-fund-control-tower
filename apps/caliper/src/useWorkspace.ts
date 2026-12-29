import { useCallback, useMemo, useRef, useState } from "react";
import {
  canonicalJson,
  describeChanges,
  record,
  recordEdits,
  type FundWorkspaceFile,
} from "./ledger.ts";

export interface LoggedAction {
  who: string;
  action: string;
  oldValue: string;
  newValue: string;
  update?: (ws: FundWorkspaceFile) => FundWorkspaceFile;
}

export interface WorkspaceStates {
  /** What is on screen, including typed edits not yet in the history. */
  current: FundWorkspaceFile;
  /** The last state the history log recorded. Typed edits are diffed
   * against this, so an edit that survives a reload is still logged. */
  logged: FundWorkspaceFile;
  /** The last state written to a fund file. */
  saved: FundWorkspaceFile;
}

/**
 * Holds the fund file. Typing changes it at once; the next logged action, save
 * or change of user first writes an entry listing what was typed.
 */
export function useWorkspace(initial: () => WorkspaceStates) {
  const [init] = useState(initial);
  const [ws, setWs] = useState(init.current);
  const [loggedWs, setLoggedWs] = useState(init.logged);
  const [savedWs, setSavedWs] = useState(init.saved);
  const current = useRef(init.current);
  const logged = useRef(init.logged);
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
        setLoggedWs(next);
        put(next);
        return next;
      }
    });
    queue.current = job.catch(() => undefined);
    return job;
  }, []);

  /** Replaces all three states. Pass the old logged/saved states when they
   * must survive (undo, saving a tie-out) so nothing is silently absorbed. */
  const replace = useCallback(
    (
      next: FundWorkspaceFile,
      loggedState: FundWorkspaceFile = next,
      savedState: FundWorkspaceFile = next,
    ) => {
      logged.current = loggedState;
      setLoggedWs(loggedState);
      put(next);
      setSavedWs(savedState);
    },
    [],
  );

  const markSaved = useCallback((file: FundWorkspaceFile) => setSavedWs(file), []);

  const unsaved = useMemo(
    () => canonicalJson(ws) !== canonicalJson(savedWs),
    [ws, savedWs],
  );
  const hasUnloggedEdits = useMemo(
    () => describeChanges(loggedWs, ws) !== null,
    [loggedWs, ws],
  );

  return { ws, loggedWs, savedWs, unsaved, hasUnloggedEdits, edit, run, replace, markSaved };
}
