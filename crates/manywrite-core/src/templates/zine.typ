// Zine: boxes of text and pictures placed anywhere on small pages, then laid
// out on letter sheets in the order that cuts and folds into a booklet.
// The page markup itself is generated (src/formats/zine.ts); these are its helpers.

// A text box's lines sit exactly 1.2em apart (as in the editor), with the
// first baseline 0.9em down, whatever the font's own metrics say.
// What the box's font lacks (most have no Greek) is drawn in Cousine.
#let zine-text(style, alignment, body) = {
  let style = (font: "Libertinus Serif") + style
  set text(..style, font: (style.font, "Cousine"), top-edge: 0.9em, bottom-edge: -0.3em)
  set par(justify: false, leading: 0em, spacing: 0em)
  align(alignment, body)
}

// One page shown on its own (the preview's page view).
#let zine-page(content) = content

// One page placed on a printed sheet; `flip` prints it upside down.
#let zine-slot(x, y, w, h, content, flip: false) = {
  let page = box(width: w, height: h, clip: true, content)
  place(top + left, dx: x, dy: y, if flip { rotate(180deg, page) } else { page })
}

// Short marks at the sheet's edges for where to cut and fold. Only the edges
// are marked, so no line shows inside the finished zine.
#let zine-guides(layout, sw, sh, pw, ph) = {
  let mark = 0.18in
  let cut = (paint: luma(150), thickness: 0.5pt)
  let fold = (paint: luma(150), thickness: 0.5pt, dash: "dotted")
  let vtick(x, stroke) = {
    place(top + left, dx: x, dy: 0pt, line(start: (0pt, 0pt), end: (0pt, mark), stroke: stroke))
    place(top + left, dx: x, dy: sh - mark, line(start: (0pt, 0pt), end: (0pt, mark), stroke: stroke))
  }
  let htick(y, stroke) = {
    place(top + left, dx: 0pt, dy: y, line(start: (0pt, 0pt), end: (mark, 0pt), stroke: stroke))
    place(top + left, dx: sw - mark, dy: y, line(start: (0pt, 0pt), end: (mark, 0pt), stroke: stroke))
  }
  if layout == "quarter" {
    vtick(pw, fold)
    htick(ph, cut)
  } else if layout == "half" {
    vtick(pw, fold)
  } else if layout == "mini" {
    // Folds between every column and across the middle; the cut runs along the
    // middle between the second and fourth folds, shown by marks where it stops.
    vtick(pw, fold)
    vtick(pw * 2, fold)
    vtick(pw * 3, fold)
    htick(ph, fold)
    for x in (pw, pw * 3) {
      place(top + left, dx: x - 0.06in, dy: ph - 0.06in, line(start: (0pt, 0pt), end: (0.12in, 0.12in), stroke: cut))
      place(top + left, dx: x - 0.06in, dy: ph + 0.06in, line(start: (0pt, 0pt), end: (0.12in, -0.12in), stroke: cut))
    }
  }
}
