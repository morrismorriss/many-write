// "/symbol", "/greek", "/accent" and "/emoji" in the plain fields: a title, a name, a note.
// The writing itself has its own "/" menu (editor/extensions.ts).

import { useEffect, useRef, useState } from "react";
import { EmojiPopover, type EmojiPoint } from "./EmojiPicker";
import { pickerCommand } from "./symbolData";

type Field = HTMLInputElement | HTMLTextAreaElement;

export function FieldPicker() {
  const [at, setAt] = useState<EmojiPoint | null>(null);
  const field = useRef<Field | null>(null);

  useEffect(() => {
    const onInput = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === "text")) || el.closest(".emoji-picker")) return;
      // A field for a folder takes "/symbol" as it is typed.
      if (field.current || /location$/.test(el.dataset.testid ?? "")) return;
      const caret = el.selectionStart ?? 0;
      const before = el.value.slice(0, caret);
      const cmd = pickerCommand(before);
      // By itself or in a word ("caf/accent"), not the end of a web address.
      if (!cmd || !/(^|\s)[\p{L}\p{N}]*$/u.test(before.slice(0, -cmd.length))) return;
      field.current = el;
      el.setSelectionRange(caret - cmd.length, caret);
      document.execCommand("delete");
      const box = el.getBoundingClientRect();
      setAt({ top: box.bottom + 4, left: box.left, kind: cmd.kind, group: cmd.group });
    };
    // The field is still being typed in while the picker has the focus: a name must not be saved halfway.
    const onBlur = (e: FocusEvent) => {
      if (field.current && e.target === field.current) e.stopPropagation();
    };
    document.addEventListener("input", onInput, true);
    document.addEventListener("focusout", onBlur, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("focusout", onBlur, true);
    };
  }, []);

  const close = (character?: string) => {
    const el = field.current;
    setAt(null);
    el?.focus();
    field.current = null;
    if (character) document.execCommand("insertText", false, character);
  };

  return at && <EmojiPopover at={at} onPick={close} onClose={() => close()} />;
}
