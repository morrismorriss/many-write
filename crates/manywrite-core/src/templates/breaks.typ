// Scene breaks: the one style a project uses, in every format that offers the choice.

/// style: none (the format's own look), "asterisks", "stars", "line", "hearts" or "image".
#let mw-break = state("mw-break", (style: none, image: none))

// Drawn rather than typed: the text fonts have no star.
#let mw-star(fill) = box(height: 0.75em, width: 0.8em, polygon(fill: fill, ..range(10).map(i => {
  let r = if calc.even(i) { 0.42em } else { 0.17em }
  let a = -90deg + i * 36deg
  (0.4em + r * calc.cos(a), 0.4em + r * calc.sin(a))
})))

/// The chosen mark, or `plain` (what this format prints for asterisks) when there is none.
#let break-mark(plain) = context {
  let b = mw-break.get()
  if b.style == "line" {
    line(length: 28%, stroke: 0.6pt + text.fill)
  } else if b.style == "hearts" {
    text(size: 0.85em, sym.suit.heart.filled + h(1.1em) + sym.suit.heart.filled + h(1.1em) + sym.suit.heart.filled)
  } else if b.style == "stars" {
    let star = mw-star(text.fill)
    star + h(0.9em) + star + h(0.9em) + star
  } else if b.style == "image" and b.image != none {
    image(b.image, width: 100%, height: 1.6em, fit: "contain")
  } else {
    plain
  }
}
