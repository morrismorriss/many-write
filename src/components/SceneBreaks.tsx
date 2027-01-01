// The one scene break style of a project, chosen in the project settings or by clicking a break in the editor.

import { useEffect, useRef, useState } from "react";
import { imageUrl, pickImage } from "../lib/backend";
import type { SceneBreakStyle } from "../project/model";
import type { ProjectStore } from "../project/store";
import { Popover } from "./Popover";

/** Each style, with what it looks like. */
// The spaces in the previews do not break.
const STYLES: [SceneBreakStyle, string, string][] = [
  ["asterisks", "Asterisks", "* * *"],
  ["stars", "Stars", "★ ★ ★"],
  ["line", "Line", "——"],
  ["hearts", "Hearts", "♥ ♥ ♥"],
  ["image", "A picture of your own", "Picture"],
];

interface ChoicesProps {
  store: ProjectStore;
  style: SceneBreakStyle;
  image: string | undefined;
  onChange: (style: SceneBreakStyle, image: string | undefined) => void;
}

export function SceneBreakChoices({ store, style, image, onChange }: ChoicesProps) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the old picture must not show while the new one loads
    setPreview(null);
    if (image) void imageUrl(store.abs(image)).then(setPreview, () => setPreview(null));
  }, [store, image]);
  const choosePicture = async () => {
    try {
      const f = await pickImage();
      if (f) onChange("image", await store.addImage(`scene-break-${f.name}`, f));
    } catch (e) {
      store.toast(`Could not add the picture: ${(e as Error).message}`, "error");
    }
  };
  return (
    <>
      <div className="segmented" data-testid="scene-break">
        {STYLES.map(([id, name, look]) => (
          <button
            type="button"
            key={id}
            className={style === id ? "on" : ""}
            aria-pressed={style === id}
            aria-label={name}
            title={name}
            data-testid={`break-${id}`}
            onClick={() => (id === "image" && !image ? void choosePicture() : onChange(id, image))}
          >
            {look}
          </button>
        ))}
      </div>
      {style === "image" && image && (
        <div className="bg-picker" style={{ marginTop: 6 }}>
          {preview ? <img className="bg-thumb" style={{ objectFit: "contain" }} src={preview} alt="" /> : <div className="bg-thumb empty" />}
          <div className="bg-picker-actions">
            <button type="button" className="btn small" onClick={() => void choosePicture()} data-testid="break-choose">
              Change picture…
            </button>
            <button type="button" className="btn small" onClick={() => onChange("asterisks", undefined)} data-testid="break-remove">
              Remove
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** The same choices, hung under the scene break that was clicked. A choice shows at once, in the whole project. */
export function SceneBreakPopover({ store, at, onClose }: { store: ProjectStore; at: HTMLElement; onClose: () => void }) {
  const anchor = useRef<HTMLElement | null>(at);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!panel.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);
  const now = store.data.settings;
  return (
    <Popover anchor={anchor} panelRef={panel} className="panel break-panel" data-testid="scene-break-menu">
      <div className="panel-title">Scene breaks in this project</div>
      <SceneBreakChoices
        store={store}
        style={store.sceneBreak()?.style ?? "asterisks"}
        image={now.sceneBreakImage}
        onChange={(sceneBreak, sceneBreakImage) => void store.updateMeta({ settings: { sceneBreak, sceneBreakImage } })}
      />
    </Popover>
  );
}
