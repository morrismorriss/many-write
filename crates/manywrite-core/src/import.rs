//! Reading other formats so they can become Many Write projects:
//! Word (.docx), PDF (text with positions), and RTF.
//! The originals are only ever read, never changed.

use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    pub text: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub bold: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub underline: bool,
}

/// One paragraph with its style name (Word style id, or "" for plain).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Para {
    pub style: String,
    pub runs: Vec<Span>,
}

impl Para {
    pub fn text(&self) -> String {
        self.runs.iter().map(|r| r.text.as_str()).collect()
    }
}

fn push_text(runs: &mut Vec<Span>, text: &str, bold: bool, italic: bool, underline: bool) {
    if text.is_empty() {
        return;
    }
    if let Some(last) = runs.last_mut() {
        if last.bold == bold && last.italic == italic && last.underline == underline {
            last.text.push_str(text);
            return;
        }
    }
    runs.push(Span {
        text: text.to_string(),
        bold,
        italic,
        underline,
    });
}

// ---------------------------------------------------------------- zip

/// Largest entry we will decompress (a .docx body is rarely over a few MB).
const MAX_ENTRY: usize = 64 * 1024 * 1024;

/// Read one file out of a zip archive (stored or deflated entries).
/// Every offset is bounds-checked, so a damaged or hostile file is an error, never a crash.
pub fn unzip_entry(zip: &[u8], name: &str) -> Result<Vec<u8>, String> {
    let bad = || "The file is damaged or not a zip (.docx) file.".to_string();
    let le16 = |o: usize| {
        zip.get(o..o + 2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]) as usize)
    };
    let le32 = |o: usize| {
        zip.get(o..o + 4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    };
    // End of central directory: scan back from the end.
    let eocd = (0..zip.len().saturating_sub(21))
        .rev()
        .find(|&i| zip[i..].starts_with(&[0x50, 0x4b, 0x05, 0x06]))
        .ok_or("Not a zip file (is this really a .docx?)")?;
    let count = le16(eocd + 10).ok_or_else(bad)?;
    let mut p = le32(eocd + 16).ok_or_else(bad)?;
    for _ in 0..count {
        if !zip
            .get(p..)
            .is_some_and(|z| z.starts_with(&[0x50, 0x4b, 0x01, 0x02]))
        {
            break;
        }

        let method = le16(p + 10).ok_or_else(bad)?;
        let csize = le32(p + 20).ok_or_else(bad)?;
        let nlen = le16(p + 28).ok_or_else(bad)?;
        let elen = le16(p + 30).ok_or_else(bad)?;
        let clen = le16(p + 32).ok_or_else(bad)?;
        let local = le32(p + 42).ok_or_else(bad)?;
        let entry = zip.get(p + 46..p + 46 + nlen).ok_or_else(bad)?;
        p += 46 + nlen + elen + clen;
        if entry != name.as_bytes() {
            continue;
        }
        let lnlen = le16(local + 26).ok_or_else(bad)?;
        let lelen = le16(local + 28).ok_or_else(bad)?;
        let start = local + 30 + lnlen + lelen;
        let data = zip
            .get(start..start.saturating_add(csize))
            .ok_or_else(bad)?;
        return match method {
            0 if data.len() <= MAX_ENTRY => Ok(data.to_vec()),
            8 => {
                miniz_oxide::inflate::decompress_to_vec_with_limit(data, MAX_ENTRY).map_err(|_| {
                    format!("{name} could not be decompressed (damaged, or larger than 64 MB).")
                })
            }
            0 => Err(format!("{name} is larger than 64 MB.")),
            m => Err(format!("Unsupported compression method {m} in {name}")),
        };
    }
    Err(format!("{name} not found in the file"))
}

/// The largest supported template archive after decompression.
const MAX_TEMPLATE_SIZE: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TemplateZipFile {
    pub path: String,
    pub content: String,
}

/// Read a flat, single-folder template archive without writing any archive path
/// to disk. This keeps extraction traversal impossible on every platform.
pub fn template_zip(zip: &[u8]) -> Result<Vec<TemplateZipFile>, String> {
    let broken = || "This template is damaged or is not a supported ZIP file.".to_string();
    let u16_at = |o: usize| {
        zip.get(o..o.checked_add(2)?)
            .map(|b| u16::from_le_bytes([b[0], b[1]]) as usize)
    };
    let u32_at = |o: usize| {
        zip.get(o..o.checked_add(4)?)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    };
    if zip.len() > MAX_TEMPLATE_SIZE {
        return Err(
            "The template ZIP is larger than the 32 MB compressed-size limit.".into(),
        );
    }
    let eocd = (0..=zip.len().saturating_sub(22))
        .rev()
        .take(65_536)
        .find(|&i| zip.get(i..i + 4) == Some(&[0x50, 0x4b, 0x05, 0x06]))
        .ok_or_else(broken)?;
    let entries = u16_at(eocd + 10).ok_or_else(broken)?;
    let central_size = u32_at(eocd + 12).ok_or_else(broken)?;
    let central_start = u32_at(eocd + 16).ok_or_else(broken)?;
    let comment_len = u16_at(eocd + 20).ok_or_else(broken)?;
    if entries == u16::MAX as usize
        || central_size == u32::MAX as usize
        || central_start == u32::MAX as usize
        || eocd
            .checked_add(22 + comment_len)
            .is_none_or(|end| end > zip.len())
        || central_start
            .checked_add(central_size)
            .is_none_or(|end| end > eocd)
        || entries > 1024
    {
        return Err("This template uses an unsupported or invalid ZIP directory.".into());
    }

    let mut pos = central_start;
    let mut root: Option<String> = None;
    let mut seen = HashSet::new();
    let mut total = 0usize;
    let mut files = Vec::new();
    for _ in 0..entries {
        if zip.get(pos..pos + 4) != Some(&[0x50, 0x4b, 0x01, 0x02]) {
            return Err(broken());
        }
        let flags = u16_at(pos + 8).ok_or_else(broken)?;
        let method = u16_at(pos + 10).ok_or_else(broken)?;
        let compressed = u32_at(pos + 20).ok_or_else(broken)?;
        let uncompressed = u32_at(pos + 24).ok_or_else(broken)?;
        let name_len = u16_at(pos + 28).ok_or_else(broken)?;
        let extra_len = u16_at(pos + 30).ok_or_else(broken)?;
        let comment_len = u16_at(pos + 32).ok_or_else(broken)?;
        let local = u32_at(pos + 42).ok_or_else(broken)?;
        let name_start = pos.checked_add(46).ok_or_else(broken)?;
        let name_end = name_start.checked_add(name_len).ok_or_else(broken)?;
        let next = name_end
            .checked_add(extra_len)
            .and_then(|n| n.checked_add(comment_len))
            .ok_or_else(broken)?;
        let name = std::str::from_utf8(zip.get(name_start..name_end).ok_or_else(broken)?)
            .map_err(|_| "The template has a non-UTF-8 file name.".to_string())?;
        pos = next;
        let is_dir = name.ends_with('/');
        let path = name.replace('\\', "/");
        let trimmed = path.strip_suffix('/').unwrap_or(&path);
        let parts: Vec<_> = trimmed.split('/').collect();
        if path.starts_with('/')
            || path.starts_with("//")
            || parts.iter().any(|part| {
                part.is_empty()
                    || *part == "."
                    || *part == ".."
                    || part.contains(':')
                    || part.contains('\0')
            })
            || parts.is_empty()
            || (parts.len() < 2 && !is_dir)
        {
            return Err(format!("The template contains an unsafe ZIP path: {name}"));
        }
        match &root {
            Some(expected) if expected != parts[0] => {
                return Err(
                    "A template ZIP must contain exactly one top-level folder.".into()
                )
            }
            None => root = Some(parts[0].to_string()),
            _ => {}
        }
        if !seen.insert(path.to_lowercase()) {
            return Err(format!("The template contains duplicate paths: {name}"));
        }
        if is_dir {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if !lower.ends_with(".md") && !lower.ends_with(".json") {
            return Err(format!("The template contains an unsupported file: {name}. Only .md and .json files are allowed."));
        }
        if parts.len() != 2 {
            return Err(format!(
                "Template files must be directly inside the top-level folder: {name}"
            ));
        }
        if flags & 1 != 0 {
            return Err(format!("The template file {name} is encrypted."));
        }
        total = total.checked_add(uncompressed).ok_or_else(broken)?;
        if total > MAX_TEMPLATE_SIZE {
            return Err(
                "The template expands beyond the 32 MB uncompressed-size limit.".into(),
            );
        }
        let local = local;
        if zip.get(local..local + 4) != Some(&[0x50, 0x4b, 0x03, 0x04]) {
            return Err(broken());
        }
        let local_name_len = u16_at(local + 26).ok_or_else(broken)?;
        let local_extra_len = u16_at(local + 28).ok_or_else(broken)?;
        let data_start = local
            .checked_add(30 + local_name_len + local_extra_len)
            .ok_or_else(broken)?;
        let data_end = data_start.checked_add(compressed).ok_or_else(broken)?;
        if zip.get(local + 30..local + 30 + local_name_len) != Some(name.as_bytes()) {
            return Err(broken());
        }
        let data = zip.get(data_start..data_end).ok_or_else(broken)?;
        let bytes = match method {
            0 if compressed == uncompressed => data.to_vec(),
            8 => {
                miniz_oxide::inflate::decompress_to_vec_with_limit(data, MAX_TEMPLATE_SIZE)
                    .map_err(|_| {
                        format!("{name} is damaged or exceeds the template size limit.")
                    })?
            }
            0 => return Err(format!("{name} has inconsistent stored sizes.")),
            _ => return Err(format!("{name} uses unsupported ZIP compression.")),
        };
        if bytes.len() != uncompressed {
            return Err(format!("{name} has an invalid uncompressed size."));
        }
        let content = String::from_utf8(bytes)
            .map_err(|_| format!("{name} is not valid UTF-8 text."))?;
        files.push(TemplateZipFile {
            path: trimmed.to_string(),
            content,
        });
    }
    if pos > central_start + central_size || root.is_none() || files.is_empty() {
        return Err(broken());
    }
    Ok(files)
}

// --------------------------------------------------------------- Word

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/// Paragraphs of a .docx, with style ids and bold/italic/underline.
pub fn docx(bytes: &[u8]) -> Result<Vec<Para>, String> {
    let xml = unzip_entry(bytes, "word/document.xml")?;
    let xml = String::from_utf8_lossy(&xml);
    let doc = roxmltree::Document::parse(&xml)
        .map_err(|e| format!("The Word file could not be read: {e}"))?;
    // Map style ids to names, so "Heading1" and custom styles like "Character" are recognisable.
    let names = unzip_entry(bytes, "word/styles.xml")
        .ok()
        .and_then(|s| {
            let s = String::from_utf8_lossy(&s).into_owned();
            let d = roxmltree::Document::parse(&s).ok()?;
            Some(
                d.descendants()
                    .filter(|n| n.has_tag_name((W, "style")))
                    .filter_map(|n| {
                        let id = n.attribute((W, "styleId"))?.to_string();
                        let name = n
                            .children()
                            .find(|c| c.has_tag_name((W, "name")))?
                            .attribute((W, "val"))?
                            .to_string();
                        Some((id, name))
                    })
                    .collect::<std::collections::HashMap<_, _>>(),
            )
        })
        .unwrap_or_default();
    let on = |n: Option<roxmltree::Node>| {
        n.is_some_and(|n| !matches!(n.attribute((W, "val")), Some("0" | "false" | "none")))
    };
    let mut out = Vec::new();
    for p in doc.descendants().filter(|n| n.has_tag_name((W, "p"))) {
        let style_id = p
            .children()
            .find(|c| c.has_tag_name((W, "pPr")))
            .and_then(|ppr| ppr.children().find(|c| c.has_tag_name((W, "pStyle"))))
            .and_then(|s| s.attribute((W, "val")))
            .unwrap_or("");
        let style = names
            .get(style_id)
            .cloned()
            .unwrap_or_else(|| style_id.to_string());
        let mut runs = Vec::new();
        for r in p.descendants().filter(|n| n.has_tag_name((W, "r"))) {
            let rpr = r.children().find(|c| c.has_tag_name((W, "rPr")));
            let flag =
                |tag: &str| on(rpr.and_then(|x| x.children().find(|c| c.has_tag_name((W, tag)))));
            let (b, i, u) = (flag("b"), flag("i"), flag("u"));
            for c in r.children() {
                if c.has_tag_name((W, "t")) {
                    push_text(&mut runs, c.text().unwrap_or(""), b, i, u);
                } else if c.has_tag_name((W, "tab")) {
                    push_text(&mut runs, "\t", b, i, u);
                } else if c.has_tag_name((W, "br")) || c.has_tag_name((W, "cr")) {
                    push_text(&mut runs, "\n", b, i, u);
                }
            }
        }
        out.push(Para { style, runs });
    }
    Ok(out)
}

// ---------------------------------------------------------------- PDF

/// One line of text on a PDF page, with its position in points from the top left.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfLine {
    pub page: usize,
    pub x: f32,
    pub y: f32,
    pub size: f32,
    pub text: String,
    pub page_width: f32,
    pub page_height: f32,
}

struct Glyphs {
    out: Vec<(f32, f32, f32, f32, String)>, // x, y, size, advance-guess, text
}

impl<'a> hayro_interpret::Device<'a> for Glyphs {
    fn set_soft_mask(&mut self, _: Option<hayro_interpret::SoftMask<'a>>) {}
    fn set_blend_mode(&mut self, _: hayro_interpret::BlendMode) {}
    fn draw_path(
        &mut self,
        _: &kurbo::BezPath,
        _: kurbo::Affine,
        _: &hayro_interpret::Paint<'a>,
        _: &hayro_interpret::PathDrawMode,
    ) {
    }
    fn push_clip_path(&mut self, _: &hayro_interpret::ClipPath) {}
    fn push_transparency_group(
        &mut self,
        _: f32,
        _: Option<hayro_interpret::SoftMask<'a>>,
        _: hayro_interpret::BlendMode,
    ) {
    }
    fn draw_glyph(
        &mut self,
        glyph: &hayro_interpret::font::Glyph<'a>,
        transform: kurbo::Affine,
        glyph_transform: kurbo::Affine,
        _: &hayro_interpret::Paint<'a>,
        _: &hayro_interpret::GlyphDrawMode,
    ) {
        let Some(u) = glyph.as_unicode() else { return };
        let text = match u {
            hayro_interpret::hayro_cmap::BfString::Char(c) => c.to_string(),
            hayro_interpret::hayro_cmap::BfString::String(s) => s,
        };
        let t = transform * glyph_transform;
        let origin = t * kurbo::Point::ORIGIN;
        // Font size: the text transform's vertical scale.
        let size = (transform * kurbo::Point::new(0.0, 1.0) - transform * kurbo::Point::ORIGIN)
            .hypot() as f32;
        // Where this glyph ends, from its advance width in glyph units.
        let adv_units = match glyph {
            hayro_interpret::font::Glyph::Outline(g) => g.advance_width().map(|a| a as f64),
            _ => None,
        };
        let end = adv_units
            .map(|a| (t * kurbo::Point::new(a, 0.0)).x as f32)
            .unwrap_or(origin.x as f32 + size * 0.5);
        self.out
            .push((origin.x as f32, origin.y as f32, size, end, text));
    }
    fn draw_image(&mut self, _: hayro_interpret::Image<'a, '_>, _: kurbo::Affine) {}
    fn pop_clip_path(&mut self) {}
    fn pop_transparency_group(&mut self) {}
}

/// One positioned glyph: left x, baseline y, size, end x, text.
type Glyph = (f32, f32, f32, f32, String);

/// Put glyphs in reading order: by baseline, then left to right. `total_cmp`
/// orders NaN instead of panicking, so a damaged PDF cannot crash the reader.
fn order_glyphs(glyphs: &mut [Glyph]) {
    glyphs.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.total_cmp(&b.0)));
}

/// The text of a PDF as positioned lines, in reading order.
pub fn pdf(bytes: Vec<u8>) -> Result<Vec<PdfLine>, String> {
    use hayro_interpret::{Context, InterpreterCache, InterpreterSettings, TransformExt};
    let pdf =
        hayro_syntax::Pdf::new(bytes).map_err(|e| format!("The PDF could not be read: {e:?}"))?;
    let cache = InterpreterCache::new();
    let mut lines = Vec::new();
    for (pi, page) in pdf.pages().iter().enumerate() {
        let (w, h) = page.render_dimensions();
        let mut ctx = Context::new(
            page.initial_transform(true).to_kurbo(),
            kurbo::Rect::new(0.0, 0.0, w as f64, h as f64),
            &cache,
            page.xref(),
            InterpreterSettings::default(),
        );
        let mut dev = Glyphs { out: Vec::new() };
        hayro_interpret::interpret_page(page, &mut ctx, &mut dev);
        // Group glyphs into lines by baseline, then order each line left to right.
        let mut glyphs = dev.out;
        order_glyphs(&mut glyphs);
        let mut cur: Vec<Glyph> = Vec::new();
        let mut flush = |cur: &mut Vec<(f32, f32, f32, f32, String)>| {
            if cur.is_empty() {
                return;
            }
            cur.sort_by(|a, b| a.0.total_cmp(&b.0));
            let size = cur.iter().map(|g| g.2).fold(0.0, f32::max);
            let mut text = String::new();
            let mut end = cur[0].0;
            let mut adv = size * 0.5;
            for g in cur.iter() {
                // A gap wider than a quarter of a character is a space (many PDFs draw no space glyphs).
                if !text.is_empty() && g.0 - end > adv.max(0.5) * 0.25 && !text.ends_with(' ') {
                    text.push(' ');
                }
                text.push_str(&g.4);
                adv = (g.3 - g.0).abs().max(size * 0.2);
                end = g.3.max(g.0);
            }
            let text = text.trim_end().to_string();
            if !text.trim().is_empty() {
                lines.push(PdfLine {
                    page: pi + 1,
                    x: cur[0].0,
                    y: cur[0].1,
                    size,
                    text,
                    page_width: w,
                    page_height: h,
                });
            }
            cur.clear();
        };
        for g in glyphs {
            if let Some(last) = cur.last() {
                if (g.1 - last.1).abs() > g.2.max(1.0) * 0.4 {
                    flush(&mut cur);
                }
            }
            cur.push(g);
        }
        flush(&mut cur);
    }
    Ok(lines)
}

/// One page of a PDF drawn as an SVG picture, with the page's size in points.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPage {
    pub page: usize,
    pub width: f32,
    pub height: f32,
    pub svg: String,
}

/// The most pages one import takes: a zine is a few sheets, not a whole book.
pub const PDF_PAGE_LIMIT: usize = 64;

/// Every page of a PDF as an SVG picture, so it can sit on a zine page. Words,
/// fonts, pictures and layout are kept exactly, because each page is drawn, not
/// re-flowed: what the PDF shows is what the zine prints.
pub fn pdf_pages(bytes: Vec<u8>) -> Result<Vec<PdfPage>, String> {
    use hayro_interpret::InterpreterSettings;
    let pdf =
        hayro_syntax::Pdf::new(bytes).map_err(|e| format!("The PDF could not be read: {e:?}"))?;
    let total = pdf.pages().len();
    if total == 0 {
        return Err("This PDF has no pages.".to_string());
    }
    if total > PDF_PAGE_LIMIT {
        return Err(format!(
            "This PDF has {total} pages. A zine import takes up to {PDF_PAGE_LIMIT}."
        ));
    }
    let cache = hayro_svg::RenderCache::new();
    let interpreter = InterpreterSettings::default();
    let render = hayro_svg::SvgRenderSettings::default();
    let mut out = Vec::with_capacity(total);
    for (pi, page) in pdf.pages().iter().enumerate() {
        let (w, h) = page.render_dimensions();
        let svg = hayro_svg::convert(page, &cache, &interpreter, &render);
        out.push(PdfPage {
            page: pi + 1,
            width: w,
            height: h,
            svg,
        });
    }
    Ok(out)
}

// ---------------------------------------------------------------- RTF

/// A small RTF reader: paragraphs, bold/italic/underline, Unicode and code-page characters.
/// Font tables, pictures, headers and other destinations are skipped.
pub fn rtf(src: &str) -> Vec<Para> {
    #[derive(Clone, Copy)]
    struct St {
        b: bool,
        i: bool,
        u: bool,
        skip: bool,
        uc: usize,
    }
    const SKIP: &[&str] = &[
        "fonttbl",
        "colortbl",
        "stylesheet",
        "info",
        "pict",
        "header",
        "footer",
        "headerl",
        "headerr",
        "footerl",
        "footerr",
        "listtable",
        "listoverridetable",
        "generator",
        "rsidtbl",
        "xmlnstbl",
        "themedata",
        "colorschememapping",
        "latentstyles",
        "datastore",
        "fldinst",
        "expandedcolortbl",
        "filetbl",
        "revtbl",
        "object",
        "nonshppict",
    ];
    let bytes = src.as_bytes();
    let mut stack: Vec<St> = Vec::new();
    let mut st = St {
        b: false,
        i: false,
        u: false,
        skip: false,
        uc: 1,
    };
    let mut paras: Vec<Para> = Vec::new();
    let mut runs: Vec<Span> = Vec::new();
    let mut pending_skip = 0usize; // characters to skip after \u
    let mut i = 0;
    let end_para = |runs: &mut Vec<Span>, paras: &mut Vec<Para>| {
        paras.push(Para {
            style: String::new(),
            runs: std::mem::take(runs),
        });
    };
    while i < bytes.len() {
        let c = bytes[i];
        match c {
            b'{' => {
                stack.push(st);
                i += 1;
            }
            b'}' => {
                if let Some(s) = stack.pop() {
                    st = s;
                }
                i += 1;
            }
            b'\\' => {
                i += 1;
                if i >= bytes.len() {
                    break;
                }
                let n = bytes[i];
                if n.is_ascii_alphabetic() {
                    let ws = i;
                    while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
                        i += 1;
                    }
                    let word = &src[ws..i];
                    let ps = i;
                    if i < bytes.len() && (bytes[i] == b'-' || bytes[i].is_ascii_digit()) {
                        i += 1;
                        while i < bytes.len() && bytes[i].is_ascii_digit() {
                            i += 1;
                        }
                    }
                    let param: Option<i32> = src[ps..i].parse().ok();
                    if i < bytes.len() && bytes[i] == b' ' {
                        i += 1;
                    }
                    let on = param != Some(0);
                    match word {
                        "par" | "sect" | "page" => {
                            if !st.skip {
                                end_para(&mut runs, &mut paras)
                            }
                        }
                        "line" => {
                            if !st.skip {
                                push_text(&mut runs, "\n", st.b, st.i, st.u)
                            }
                        }
                        "tab" => {
                            if !st.skip {
                                push_text(&mut runs, "\t", st.b, st.i, st.u)
                            }
                        }
                        "emdash" => push_text(&mut runs, "—", st.b, st.i, st.u),
                        "endash" => push_text(&mut runs, "–", st.b, st.i, st.u),
                        "lquote" => push_text(&mut runs, "‘", st.b, st.i, st.u),
                        "rquote" => push_text(&mut runs, "’", st.b, st.i, st.u),
                        "ldblquote" => push_text(&mut runs, "“", st.b, st.i, st.u),
                        "rdblquote" => push_text(&mut runs, "”", st.b, st.i, st.u),
                        "bullet" => push_text(&mut runs, "•", st.b, st.i, st.u),
                        "b" => st.b = on,
                        "i" => st.i = on,
                        "ul" => st.u = on,
                        "ulnone" => st.u = false,
                        "plain" => {
                            st.b = false;
                            st.i = false;
                            st.u = false;
                        }
                        "uc" => st.uc = param.unwrap_or(1).max(0) as usize,
                        "u" => {
                            if let Some(mut v) = param {
                                if v < 0 {
                                    v += 65536;
                                }
                                if !st.skip {
                                    if let Some(ch) = char::from_u32(v as u32) {
                                        push_text(&mut runs, &ch.to_string(), st.b, st.i, st.u);
                                    }
                                }
                                pending_skip = st.uc;
                            }
                        }
                        w if SKIP.contains(&w) => st.skip = true,
                        _ => {}
                    }
                    continue;
                }
                match n {
                    b'\'' => {
                        let hex = src
                            .get(i + 1..i + 3)
                            .and_then(|h| u8::from_str_radix(h, 16).ok());
                        i += 3;
                        if pending_skip > 0 {
                            pending_skip -= 1;
                        } else if let Some(byte) = hex {
                            if !st.skip {
                                push_text(&mut runs, &cp1252(byte).to_string(), st.b, st.i, st.u);
                            }
                        }
                    }
                    b'*' => {
                        st.skip = true;
                        i += 1;
                    }
                    b'~' => {
                        if !st.skip {
                            push_text(&mut runs, "\u{a0}", st.b, st.i, st.u);
                        }
                        i += 1;
                    }
                    b'\n' | b'\r' => {
                        if !st.skip {
                            end_para(&mut runs, &mut paras);
                        }
                        i += 1;
                    }
                    b'-' | b'_' => i += 1,
                    other => {
                        if !st.skip {
                            push_text(&mut runs, &(other as char).to_string(), st.b, st.i, st.u);
                        }
                        i += 1;
                    }
                }
            }
            b'\r' | b'\n' => i += 1,
            _ => {
                // Plain text up to the next control character (keeps UTF-8 intact).
                let s = i;
                while i < bytes.len() && !matches!(bytes[i], b'\\' | b'{' | b'}' | b'\r' | b'\n') {
                    i += 1;
                }
                let mut text = &src[s..i];
                while pending_skip > 0 && !text.is_empty() {
                    let mut it = text.chars();
                    it.next();
                    text = it.as_str();
                    pending_skip -= 1;
                }
                if !st.skip {
                    push_text(&mut runs, text, st.b, st.i, st.u);
                }
            }
        }
    }
    if !runs.is_empty() {
        end_para(&mut runs, &mut paras);
    }
    paras
}

fn cp1252(b: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž',
        '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}',
        'ž', 'Ÿ',
    ];
    if (0x80..0xa0).contains(&b) {
        HIGH[(b - 0x80) as usize]
    } else {
        b as char
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glyph_order_survives_nan_coordinates() {
        // A damaged PDF can carry NaN positions; ordering must not panic.
        let mut glyphs: Vec<Glyph> = vec![
            (f32::NAN, 10.0, 12.0, 20.0, "b".into()),
            (5.0, f32::NAN, 12.0, 9.0, "a".into()),
            (5.0, 10.0, 12.0, 9.0, "c".into()),
        ];
        order_glyphs(&mut glyphs);
        assert_eq!(glyphs.len(), 3);
        // Finite glyphs are ordered left to right.
        let xs: Vec<f32> = glyphs
            .iter()
            .map(|g| g.0)
            .filter(|x| x.is_finite())
            .collect();
        assert_eq!(xs, vec![5.0, 5.0]);
    }

    #[test]
    fn rtf_paragraphs_marks_and_unicode() {
        let src = r"{\rtf1\ansi{\fonttbl{\f0 Courier;}}{\colortbl;\red0\green0\blue0;}\f0 Hello \b bold\b0  and \i it\i0 .\par Caf\'e9 \u8212? done\par}";
        let p = rtf(src);
        assert_eq!(p.len(), 2);
        assert_eq!(p[0].text(), "Hello bold and it.");
        assert!(p[0].runs.iter().any(|r| r.bold && r.text == "bold"));
        assert!(p[0].runs.iter().any(|r| r.italic && r.text == "it"));
        assert_eq!(p[1].text(), "Café — done");
    }

    #[test]
    fn docx_round_trip_through_our_own_writer() {
        let doc: crate::export::ExportDoc = serde_json::from_value(serde_json::json!({
            "title": "T", "template": "screenplay",
            "blocks": [
                {"kind": "scene_heading", "runs": [{"text": "INT. HOUSE - DAY"}]},
                {"kind": "character", "runs": [{"text": "ANNA"}]},
                {"kind": "dialogue", "runs": [{"text": "Hi "}, {"text": "there", "italic": true}]},
            ]
        }))
        .unwrap();
        let bytes = crate::export::docx(&doc).unwrap();
        let paras = docx(&bytes).unwrap();
        assert_eq!(paras.len(), 3);
        assert_eq!(paras[0].style, "Scene Heading");
        assert_eq!(paras[1].style, "Character");
        assert_eq!(paras[2].text(), "Hi there");
        assert!(paras[2].runs[1].italic);
    }

    #[test]
    fn pdf_text_with_positions() {
        // Typeset a tiny screenplay with our own engine, then read it back.
        let src = "#import \"/mw/screenplay.typ\": *\n#show: conf.with(title: \"T\", title-page: false)\n#el(\"scene_heading\", none)[#\"INT. HOUSE - DAY\"]\n#el(\"character\", \"scene_heading\")[#\"ANNA\"]\n#el(\"dialogue\", \"character\")[#\"Hello there.\"]\n";
        let mut engine = crate::engine::Engine::new();
        assert!(engine.compile(src, &[]).ok);
        let all = pdf(engine.pdf().unwrap()).unwrap();
        // The page number "1." sits at the top right, above the text.
        assert_eq!(all[0].text, "1.", "{all:?}");
        assert!(all[0].x > 500.0 && all[0].y < all[1].y, "{all:?}");
        let lines = &all[1..];
        let texts: Vec<_> = lines.iter().map(|l| l.text.as_str()).collect();
        assert_eq!(
            texts,
            ["INT. HOUSE - DAY", "ANNA", "Hello there."],
            "{lines:?}"
        );
        // The cue sits about 2.2in right of the action margin, dialogue about 1in.
        assert!((lines[1].x - lines[0].x - 158.4).abs() < 3.0, "{lines:?}");
        assert!((lines[2].x - lines[0].x - 72.0).abs() < 3.0, "{lines:?}");
    }

    #[test]
    fn pdf_pages_become_pictures_a_zine_can_print() {
        // A two-by-two red PNG, so the PDF carries a picture as well as words.
        const DOT_PNG: &[u8] = &[
            137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 2,
            8, 2, 0, 0, 0, 253, 212, 154, 115, 0, 0, 0, 16, 73, 68, 65, 84, 120, 156, 99, 184,
            96, 96, 0, 68, 12, 16, 10, 0, 35, 206, 4, 193, 47, 83, 255, 231, 0, 0, 0, 0, 73, 69,
            78, 68, 174, 66, 96, 130,
        ];
        let dir = std::env::temp_dir().join(format!("mw-pdf-zine-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("dot.png"), DOT_PNG).unwrap();

        // A PDF page with words, a rule and a picture.
        let src = "#set page(width: 4.25in, height: 5.5in, margin: 12pt)\n#set text(size: 12pt)\nHello there\n#line(length: 100%)\n#image(\"/dot.png\", width: 1in)\n";
        let mut engine = crate::engine::Engine::new();
        engine.set_root(Some(dir.clone()));
        let report = engine.compile(src, &[]);
        assert!(report.ok, "errors: {:?}", report.errors);
        let pages = pdf_pages(engine.pdf().unwrap()).unwrap();
        assert_eq!(pages.len(), 1);
        assert!(pages[0].svg.contains("<svg"), "{}", &pages[0].svg[..80.min(pages[0].svg.len())]);
        // Pictures travel inside the SVG, so a photo on the page is not lost.
        assert!(pages[0].svg.contains("data:image/png;base64,"));
        assert!(pages[0].width > 300.0 && pages[0].height > 390.0);

        // The SVG is a picture Typst places on a zine page, exactly as the app does.
        std::fs::write(dir.join("page.svg"), &pages[0].svg).unwrap();
        let mut zine = crate::engine::Engine::new();
        zine.set_root(Some(dir.clone()));
        let zsrc = "#set page(width: 4.25in, height: 5.5in, margin: 0pt)\n#box(width: 4.25in, height: 5.5in, clip: true, image(\"/page.svg\", width: 100%, height: 100%, fit: \"contain\"))\n";
        let zreport = zine.compile(zsrc, &[]);
        assert!(zreport.ok, "errors: {:?}", zreport.errors);
        assert_eq!(zreport.page_count, 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn damaged_zip_files_are_errors_not_crashes() {
        let good = crate::export::zip_store(&[("word/document.xml", b"<x/>".to_vec())]);
        // Every truncation, and every single-byte corruption of the header fields, must return Ok or Err.
        for n in 0..good.len() {
            let _ = unzip_entry(&good[..n], "word/document.xml");
        }
        for i in 0..good.len() {
            for v in [0u8, 0xff, 0x7f] {
                let mut bad = good.clone();
                bad[i] = v;
                let _ = unzip_entry(&bad, "word/document.xml");
                let _ = docx(&bad);
            }
        }
        assert!(unzip_entry(b"not a zip", "x").is_err());
    }

    #[test]
    fn template_zip_reads_only_safe_flat_text_files() {
        let archive = crate::export::zip_store(&[
            ("Novel/template.json", br#"{"name":"Novel"}"#.to_vec()),
            ("Novel/02-second.md", b"Second".to_vec()),
            ("Novel/01-first.md", b"First".to_vec()),
        ]);
        let files = template_zip(&archive).unwrap();
        assert_eq!(
            files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(),
            [
                "Novel/template.json",
                "Novel/02-second.md",
                "Novel/01-first.md"
            ]
        );
        assert_eq!(files[1].content, "Second");
    }

    #[test]
    fn template_zip_rejects_traversal_unsupported_files_and_broken_archives() {
        for name in [
            "Novel/../outside.md",
            "Novel/..\\outside.md",
            "/Novel/01.md",
            "Novel/image.png",
        ] {
            let archive = crate::export::zip_store(&[(name, b"bad".to_vec())]);
            assert!(template_zip(&archive).is_err(), "{name}");
        }
        assert!(template_zip(b"not a zip").is_err());
    }

    #[test]
    fn zip_bombs_are_refused() {
        // 300 MB of zeros compresses to a few hundred KB.
        let big = vec![0u8; 300 * 1024 * 1024];
        let deflated = miniz_oxide::deflate::compress_to_vec(&big, 6);
        drop(big);
        // Build a one-entry zip by hand with method 8.
        let mut z = Vec::new();
        let name = b"word/document.xml";
        z.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        z.extend_from_slice(&[20, 0, 0, 0, 8, 0, 0, 0, 0x21, 0]);
        z.extend_from_slice(&0u32.to_le_bytes());
        z.extend_from_slice(&(deflated.len() as u32).to_le_bytes());
        z.extend_from_slice(&(300u32 * 1024 * 1024).to_le_bytes());
        z.extend_from_slice(&(name.len() as u16).to_le_bytes());
        z.extend_from_slice(&0u16.to_le_bytes());
        z.extend_from_slice(name);
        z.extend_from_slice(&deflated);
        let cd = z.len() as u32;
        z.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        z.extend_from_slice(&[20, 0, 20, 0, 0, 0, 8, 0, 0, 0, 0x21, 0]);
        z.extend_from_slice(&0u32.to_le_bytes());
        z.extend_from_slice(&(deflated.len() as u32).to_le_bytes());
        z.extend_from_slice(&(300u32 * 1024 * 1024).to_le_bytes());
        z.extend_from_slice(&(name.len() as u16).to_le_bytes());
        z.extend_from_slice(&[0u8; 12]);
        z.extend_from_slice(&0u32.to_le_bytes());
        z.extend_from_slice(name);
        let cd_size = z.len() as u32 - cd;
        z.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        z.extend_from_slice(&[0, 0, 0, 0, 1, 0, 1, 0]);
        z.extend_from_slice(&cd_size.to_le_bytes());
        z.extend_from_slice(&cd.to_le_bytes());
        z.extend_from_slice(&0u16.to_le_bytes());
        assert!(
            unzip_entry(&z, "word/document.xml").is_err(),
            "a 300 MB entry must be refused"
        );
    }
}
