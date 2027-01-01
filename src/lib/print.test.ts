import { expect, it } from "vitest";
import { upright } from "./print";

it("leaves portrait pages alone", () => {
  const p = { width: 612, height: 792, svgs: ["<svg/>"] };
  expect(upright(p)).toEqual(p);
});

it("turns landscape sheets a quarter at full size", () => {
  const r = upright({ width: 792, height: 612, svgs: ['<svg class="d" viewBox="0 0 792 612" width="792pt" height="612pt" xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>'] });
  expect([r.width, r.height]).toEqual([612, 792]);
  expect(r.svgs[0]).toContain('viewBox="0 0 612 792"');
  expect(r.svgs[0]).toContain('<svg class="d" viewBox="0 0 792 612" xmlns="http://www.w3.org/2000/svg" width="792" height="612"><path');
});
