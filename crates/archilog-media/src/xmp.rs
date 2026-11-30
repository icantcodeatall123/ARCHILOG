//! XMP packet reading: find the packet in the file bytes and read the few properties Archilog
//! uses with quick-xml (namespace-aware, so unusual prefixes still work).

use quick_xml::NsReader;
use quick_xml::XmlVersion;
use quick_xml::events::{BytesStart, Event};
use quick_xml::name::{Namespace, ResolveResult};

/// Fields Archilog reads from an embedded XMP packet.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct XmpData {
    /// dc:subject keywords.
    pub subjects: Vec<String>,
    /// lr:hierarchicalSubject paths, e.g. "Elements|Structure|Beam".
    pub hierarchical: Vec<String>,
    pub title: Option<String>,
    pub creators: Vec<String>,
    /// photoshop:Credit
    pub credit: Option<String>,
    /// photoshop:Source
    pub source: Option<String>,
}

/// Read the XMP packet embedded in an image file. `None` when there is no packet or it is not
/// well-formed enough to read anything.
pub fn read(bytes: &[u8]) -> Option<XmpData> {
    let packet = find_packet(bytes)?;
    let text = String::from_utf8_lossy(packet);
    parse(&text)
}

const JPEG_XMP_HEADER: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";

/// Locate the packet. For JPEG only the APP1 segments before the image data are searched; for
/// everything else (PNG iTXt, TIFF tag 700, WebP chunk, HEIF item) a byte search finds the raw
/// packet.
fn find_packet(bytes: &[u8]) -> Option<&[u8]> {
    if bytes.starts_with(&[0xFF, 0xD8]) {
        match jpeg_xmp_segment(bytes) {
            JpegXmp::Found(seg) => return trim_packet(seg).or(Some(seg)),
            JpegXmp::None => return None,
            JpegXmp::Malformed => {}
        }
    }
    trim_packet(bytes)
}

enum JpegXmp<'a> {
    Found(&'a [u8]),
    None,
    Malformed,
}

/// Walk the JPEG marker segments up to the first scan and return the standard XMP APP1 payload.
fn jpeg_xmp_segment(bytes: &[u8]) -> JpegXmp<'_> {
    let mut i = 2;
    loop {
        // Skip fill bytes before the marker.
        while bytes.get(i) == Some(&0xFF) && bytes.get(i + 1) == Some(&0xFF) {
            i += 1;
        }
        let (Some(&0xFF), Some(&marker)) = (bytes.get(i), bytes.get(i + 1)) else {
            return JpegXmp::Malformed;
        };
        match marker {
            // Start of scan or end of image: no XMP in the header.
            0xDA | 0xD9 => return JpegXmp::None,
            // Standalone markers without a length.
            0x01 | 0xD0..=0xD7 => {
                i += 2;
                continue;
            }
            _ => {}
        }
        let (Some(&hi), Some(&lo)) = (bytes.get(i + 2), bytes.get(i + 3)) else {
            return JpegXmp::Malformed;
        };
        let len = usize::from(u16::from_be_bytes([hi, lo]));
        if len < 2 || i + 2 + len > bytes.len() {
            return JpegXmp::Malformed;
        }
        let payload = &bytes[i + 4..i + 2 + len];
        if marker == 0xE1
            && let Some(xmp) = payload.strip_prefix(JPEG_XMP_HEADER)
        {
            return JpegXmp::Found(xmp);
        }
        i += 2 + len;
    }
}

/// Cut the `<x:xmpmeta>` element (or a bare `<rdf:RDF>`) out of a larger buffer.
fn trim_packet(bytes: &[u8]) -> Option<&[u8]> {
    for (open, close) in [
        (&b"<x:xmpmeta"[..], &b"</x:xmpmeta>"[..]),
        (b"<x:xapmeta", b"</x:xapmeta>"),
        (b"<rdf:RDF", b"</rdf:RDF>"),
    ] {
        if let Some(start) = find(bytes, open, 0)
            && let Some(end) = find(bytes, close, start)
        {
            return Some(&bytes[start..end + close.len()]);
        }
    }
    None
}

/// First index of `needle` in `hay` at or after `from`.
fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    let first = *needle.first()?;
    let last_start = hay.len().checked_sub(needle.len())?;
    let mut i = from;
    while i <= last_start {
        let p = hay[i..=last_start].iter().position(|&b| b == first)?;
        i += p;
        if &hay[i..i + needle.len()] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

const NS_RDF: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const NS_DC: &str = "http://purl.org/dc/elements/1.1/";
const NS_LR: &str = "http://ns.adobe.com/lightroom/1.0/";
const NS_PS: &str = "http://ns.adobe.com/photoshop/1.0/";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Prop {
    Subject,
    Hierarchical,
    Title,
    Creator,
    Credit,
    Source,
}

/// The namespaces of interest, resolved to an owned value so the reader can be used again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Ns {
    Rdf,
    Dc,
    Lr,
    Photoshop,
    Other,
}

impl Ns {
    fn of(r: &ResolveResult<'_>) -> Self {
        match r {
            ResolveResult::Bound(Namespace(NS_RDF)) => Self::Rdf,
            ResolveResult::Bound(Namespace(NS_DC)) => Self::Dc,
            ResolveResult::Bound(Namespace(NS_LR)) => Self::Lr,
            ResolveResult::Bound(Namespace(NS_PS)) => Self::Photoshop,
            _ => Self::Other,
        }
    }
}

impl Prop {
    fn of(ns: Ns, local: &str) -> Option<Self> {
        match (ns, local) {
            (Ns::Dc, "subject") => Some(Self::Subject),
            (Ns::Lr, "hierarchicalSubject") => Some(Self::Hierarchical),
            (Ns::Dc, "title") => Some(Self::Title),
            (Ns::Dc, "creator") => Some(Self::Creator),
            (Ns::Photoshop, "Credit") => Some(Self::Credit),
            (Ns::Photoshop, "Source") => Some(Self::Source),
            _ => None,
        }
    }
}

#[derive(Default)]
struct Builder {
    data: XmpData,
    title_default: Option<String>,
    title_first: Option<String>,
    found: bool,
}

impl Builder {
    /// A value of a list item (`rdf:li`), or the plain text of a property without a list.
    fn item(&mut self, prop: Prop, value: &str, lang: Option<&str>) {
        let value = value.trim();
        if value.is_empty() {
            return;
        }
        self.found = true;
        let v = value.to_string();
        match prop {
            Prop::Subject => self.data.subjects.push(v),
            Prop::Hierarchical => self.data.hierarchical.push(v),
            Prop::Creator => self.data.creators.push(v),
            Prop::Title => {
                if lang.is_some_and(|l| l.eq_ignore_ascii_case("x-default")) {
                    self.title_default.get_or_insert(v);
                } else {
                    self.title_first.get_or_insert(v);
                }
            }
            Prop::Credit => {
                self.data.credit.get_or_insert(v);
            }
            Prop::Source => {
                self.data.source.get_or_insert(v);
            }
        }
    }

    fn finish(mut self) -> Option<XmpData> {
        self.data.title = self.title_default.or(self.title_first);
        self.found.then_some(self.data)
    }
}

/// Parse an XMP packet. Reads `dc:subject`, `lr:hierarchicalSubject`, `dc:title` (x-default
/// first), `dc:creator`, `photoshop:Credit` and `photoshop:Source` (as attributes of
/// `rdf:Description` or as child elements). A packet that breaks off keeps what was read.
pub fn parse(xml: &str) -> Option<XmpData> {
    let mut reader = NsReader::from_str(xml);
    let mut out = Builder::default();
    let mut depth = 0usize;
    // The property element being read and its depth.
    let mut prop: Option<(Prop, usize)> = None;
    // The open rdf:li inside it: its xml:lang and depth.
    let mut li: Option<(Option<String>, usize)> = None;
    let mut saw_li = false;
    let mut text = String::new();

    // A read error ends the loop: keep what was read so far.
    while let Ok((resolved, event)) = reader.read_resolved_event() {
        let ns = Ns::of(&resolved);
        match event {
            Event::Start(e) => {
                depth += 1;
                let local = local_name(&e);
                if prop.is_none() {
                    if ns == Ns::Rdf && local == "Description" {
                        description_attributes(&reader, &e, &mut out);
                    } else if let Some(p) = Prop::of(ns, &local) {
                        prop = Some((p, depth));
                        saw_li = false;
                        text.clear();
                    }
                } else if li.is_none() && ns == Ns::Rdf && local == "li" {
                    li = Some((lang_of(&e), depth));
                    saw_li = true;
                    text.clear();
                }
            }
            Event::Empty(e) => {
                let local = local_name(&e);
                if prop.is_none() && ns == Ns::Rdf && local == "Description" {
                    description_attributes(&reader, &e, &mut out);
                }
            }
            Event::End(_) => {
                if let Some((lang, d)) = &li
                    && *d == depth
                {
                    if let Some((p, _)) = prop {
                        out.item(p, &text, lang.as_deref());
                    }
                    li = None;
                    text.clear();
                } else if let Some((p, d)) = prop
                    && d == depth
                {
                    if !saw_li {
                        out.item(p, &text, None);
                    }
                    prop = None;
                    text.clear();
                }
                depth = depth.saturating_sub(1);
            }
            Event::Text(t) if prop.is_some() => text.push_str(&t.xml10_content()),
            Event::CData(t) if prop.is_some() => text.push_str(&t.xml10_content()),
            Event::GeneralRef(r) if prop.is_some() => match r.resolve_char_ref() {
                Ok(Some(c)) => text.push(c),
                _ => match quick_xml::escape::resolve_predefined_entity(&r) {
                    Some(s) => text.push_str(s),
                    None => {
                        text.push('&');
                        text.push_str(&r);
                        text.push(';');
                    }
                },
            },
            Event::Eof => break,
            _ => {}
        }
    }
    out.finish()
}

fn local_name(e: &BytesStart<'_>) -> String {
    e.local_name().as_ref().to_string()
}

fn lang_of(e: &BytesStart<'_>) -> Option<String> {
    e.attributes()
        .flatten()
        .find(|a| a.key.as_ref() == "xml:lang")
        .and_then(|a| a.normalized_value(XmlVersion::Implicit1_0).ok())
        .map(|v| v.into_owned())
}

/// Simple properties written as attributes: `<rdf:Description photoshop:Credit="…">`.
fn description_attributes(reader: &NsReader<&[u8]>, e: &BytesStart<'_>, out: &mut Builder) {
    for attr in e.attributes().flatten() {
        let (ns, local) = reader.resolver().resolve_attribute(attr.key);
        let Some(p) = Prop::of(Ns::of(&ns), local.as_ref()) else {
            continue;
        };
        if matches!(p, Prop::Credit | Prop::Source | Prop::Title)
            && let Ok(v) = attr.normalized_value(XmlVersion::Implicit1_0)
        {
            out.item(p, &v, None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: &str = r#"<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:lr="http://ns.adobe.com/lightroom/1.0/"
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    photoshop:Credit="Studio &amp; Co"
    photoshop:Source="Book">
   <dc:subject><rdf:Bag><rdf:li>Beam</rdf:li><rdf:li> Glulam </rdf:li><rdf:li/></rdf:Bag></dc:subject>
   <lr:hierarchicalSubject><rdf:Bag><rdf:li>Elements|Structure|Beam</rdf:li></rdf:Bag></lr:hierarchicalSubject>
   <dc:title><rdf:Alt><rdf:li xml:lang="fr">Faîtage</rdf:li><rdf:li xml:lang="x-default">Ridge</rdf:li></rdf:Alt></dc:title>
   <dc:creator><rdf:Seq><rdf:li>H&#xE9;l&#232;ne Binet</rdf:li><rdf:li>A &lt;B&gt;</rdf:li></rdf:Seq></dc:creator>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>"#;

    #[test]
    fn reads_all_fields_and_unescapes() {
        let x = parse(FULL).unwrap();
        assert_eq!(x.subjects, ["Beam", "Glulam"]);
        assert_eq!(x.hierarchical, ["Elements|Structure|Beam"]);
        assert_eq!(x.title.as_deref(), Some("Ridge"));
        assert_eq!(x.creators, ["Hélène Binet", "A <B>"]);
        assert_eq!(x.credit.as_deref(), Some("Studio & Co"));
        assert_eq!(x.source.as_deref(), Some("Book"));
    }

    #[test]
    fn other_prefixes_and_child_elements() {
        let xml = r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
          <r:Description xmlns:p="http://ns.adobe.com/photoshop/1.0/" xmlns:d="http://purl.org/dc/elements/1.1/">
            <p:Credit>Credit &amp; more</p:Credit>
            <p:Source><![CDATA[Archive <scan>]]></p:Source>
            <d:title><r:Alt><r:li xml:lang="en">English only</r:li></r:Alt></d:title>
            <d:subject><r:Bag><r:li>Roof</r:li></r:Bag></d:subject>
          </r:Description></r:RDF></x:xmpmeta>"#;
        let x = parse(xml).unwrap();
        assert_eq!(x.credit.as_deref(), Some("Credit & more"));
        assert_eq!(x.source.as_deref(), Some("Archive <scan>"));
        assert_eq!(x.title.as_deref(), Some("English only"));
        assert_eq!(x.subjects, ["Roof"]);
        assert!(x.creators.is_empty());
    }

    #[test]
    fn finds_packet_in_jpeg_app1_and_in_raw_bytes() {
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00];
        let mut payload = JPEG_XMP_HEADER.to_vec();
        payload.extend_from_slice(FULL.as_bytes());
        jpeg.extend_from_slice(&[0xFF, 0xE1]);
        jpeg.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
        jpeg.extend_from_slice(&payload);
        jpeg.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02, 1, 2, 3, 0xFF, 0xD9]);
        assert_eq!(read(&jpeg).unwrap().subjects, ["Beam", "Glulam"]);

        let mut png_like = b"\x89PNG\r\n\x1a\n....iTXtXML:com.adobe.xmp\0\0\0\0\0".to_vec();
        png_like.extend_from_slice(FULL.as_bytes());
        png_like.extend_from_slice(b"....IEND");
        assert_eq!(read(&png_like).unwrap().title.as_deref(), Some("Ridge"));
    }

    #[test]
    fn no_packet_or_broken_packet() {
        assert_eq!(read(b""), None);
        assert_eq!(read(&[0xFF, 0xD8, 0xFF, 0xDA, 0, 2]), None);
        assert_eq!(read(b"<x:xmpmeta>never closed"), None);
        assert_eq!(parse("<not xml"), None);
        // Breaks off after the first property: keep it.
        let cut = r#"<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:subject><rdf:Bag><rdf:li>Beam</rdf:li></rdf:Bag></dc:subject><dc:title><rdf:Alt><rdf:li>"#;
        assert_eq!(parse(cut).unwrap().subjects, ["Beam"]);
    }
}
