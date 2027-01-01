import { useEffect, useRef, useState } from "react";
import { fsApi, join } from "../lib/backend";
import { nameProblem } from "../project/names";

/** Is `name` taken in this folder, by a name that differs only in capitals too? Says so, or null. */
async function takenProblem(location: string, name: string): Promise<string | null> {
  // A folder typed by hand may not be looked into yet; making the project asks for it and checks again.
  const taken = await fsApi.taken(join(location, name)).catch(() => null);
  return taken ? `There is already a “${taken}” in this folder. Choose another name.` : null;
}

/** The name for a new project folder, what is wrong with it (null when it can be used), and a last check before it is made. */
export function useProjectName(location: string, initial: string | undefined) {
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? initial ?? "";
  const name = value.trim();
  const bad = nameProblem(value);
  const [taken, setTaken] = useState<{ at: string; problem: string | null } | null>(null);
  const at = join(location, name);
  useEffect(() => {
    if (bad || !location) return;
    let gone = false;
    void takenProblem(location, name).then((problem) => !gone && setTaken({ at, problem }));
    return () => {
      gone = true;
    };
  }, [bad, location, name, at]);
  const problem = initial === undefined ? null : (bad ?? (taken?.at === at ? taken.problem : null));
  const check = async () => {
    const found = bad ?? (await takenProblem(location, name));
    setTaken({ at, problem: found });
    return !found;
  };
  return { value, name, problem, set: setTyped, check };
}

/** The "Project name" field, with its text selected and its problem right under it. */
export function NameField({ field, label = "Project name" }: { field: { value: string; problem: string | null; set: (v: string) => void }; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <label className="field">
      <span>{label}</span>
      <input ref={input} value={field.value} onChange={(e) => field.set(e.target.value)} aria-invalid={!!field.problem} data-testid="project-name" />
      {field.problem && (
        <span className="field-error" role="alert" data-testid="name-problem">
          {field.problem}
        </span>
      )}
    </label>
  );
}
