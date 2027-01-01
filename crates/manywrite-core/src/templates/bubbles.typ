// Text-message bubbles for books, articles and documents: grey on the left
// (the other person), blue on the right (the phone's owner). A bubble is as
// wide as its text, up to about two thirds of the line. In a group chat the
// sender's name stands beside it, in a column of its own so the bubbles line up.

#let text-bubble(kind, prev, body, sender: none) = {
  let mine = kind == "text_right"
  // Messages in one exchange sit close together.
  let gap = if prev in ("text_left", "text_right") { if prev == kind { 0.3em } else { 0.55em } } else { 1em }
  block(above: gap, below: 0pt, width: 100%, layout(size => {
    let inner = text(fill: if mine { white } else { black }, body)
    let w = calc.min(measure(inner).width, size.width * 0.66)
    let side = if mine { right } else { left }
    let bubble = align(side,
      block(width: w + 1.6em, inset: (x: 0.8em, y: 0.45em), radius: 0.95em, breakable: false,
        fill: if mine { rgb("#2f7cf6") } else { luma(229) },
        par(first-line-indent: 0pt, hanging-indent: 0pt, justify: false, leading: 0.5em, inner)))
    if sender == none { bubble } else {
      let name = align(if mine { left } else { right }, pad(top: 0.58em, text(size: 0.78em,
        par(first-line-indent: 0pt, hanging-indent: 0pt, justify: false, leading: 0.35em, sender))))
      let cells = if mine { (bubble, name) } else { (name, bubble) }
      let column = size.width * 0.16
      block(breakable: false, grid(columns: if mine { (1fr, column) } else { (column, 1fr) }, column-gutter: 0.5em, ..cells))
    }
  }))
}
