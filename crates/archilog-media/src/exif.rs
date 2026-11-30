//! EXIF reading with kamadak-exif, from the file bytes (JPEG, TIFF, PNG, WebP, and HEIF
//! containers). Formats without EXIF (GIF, BMP) give `None`.

use std::io::Cursor;

use archilog_core::geometry::ExifOrientation;
use exif::{In, Tag, Value};

/// The EXIF fields Archilog uses.
#[derive(Debug, Clone, PartialEq)]
pub struct ExifData {
    /// Orientation tag (274); 1 when missing or out of range.
    pub orientation: ExifOrientation,
    /// DateTimeOriginal as `YYYY-MM-DDTHH:MM:SS` (no zone).
    pub taken_at: Option<String>,
    /// "Make Model", without repeating the make when the model already starts with it.
    pub camera: Option<String>,
    pub lens: Option<String>,
    /// Signed decimal degrees (south and west are negative).
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
}

impl Default for ExifData {
    fn default() -> Self {
        Self {
            orientation: ExifOrientation::NORMAL,
            taken_at: None,
            camera: None,
            lens: None,
            gps_lat: None,
            gps_lon: None,
        }
    }
}

/// Parse the EXIF block of an image file. `None` when there is none or it cannot be parsed.
pub fn read(bytes: &[u8]) -> Option<ExifData> {
    let exif = parse(bytes)?;
    Some(ExifData {
        orientation: orientation_of(&exif),
        taken_at: taken_at(&exif),
        camera: camera(ascii(&exif, Tag::Make), ascii(&exif, Tag::Model)),
        lens: ascii(&exif, Tag::LensModel),
        gps_lat: gps_coord(&exif, Tag::GPSLatitude, Tag::GPSLatitudeRef, 'S', 90.0),
        gps_lon: gps_coord(&exif, Tag::GPSLongitude, Tag::GPSLongitudeRef, 'W', 180.0),
    })
}

/// EXIF orientation of an image file; 1 when there is no EXIF.
pub fn orientation(bytes: &[u8]) -> ExifOrientation {
    parse(bytes)
        .map(|e| orientation_of(&e))
        .unwrap_or(ExifOrientation::NORMAL)
}

fn parse(bytes: &[u8]) -> Option<exif::Exif> {
    let mut reader = exif::Reader::new();
    reader.continue_on_error(true);
    match reader.read_from_container(&mut Cursor::new(bytes)) {
        Ok(exif) => Some(exif),
        // Keep what could be read from a partly broken block.
        Err(e) => e.distill_partial_result(|_| {}).ok(),
    }
}

fn orientation_of(exif: &exif::Exif) -> ExifOrientation {
    exif.get_field(Tag::Orientation, In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .and_then(|v| u16::try_from(v).ok())
        .map(ExifOrientation::new)
        .unwrap_or(ExifOrientation::NORMAL)
}

fn ascii(exif: &exif::Exif, tag: Tag) -> Option<String> {
    let field = exif.get_field(tag, In::PRIMARY)?;
    let Value::Ascii(parts) = &field.value else {
        return None;
    };
    let s = String::from_utf8_lossy(parts.first()?);
    let s = s.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    (!s.is_empty()).then(|| s.to_string())
}

fn taken_at(exif: &exif::Exif) -> Option<String> {
    let field = exif.get_field(Tag::DateTimeOriginal, In::PRIMARY)?;
    let Value::Ascii(parts) = &field.value else {
        return None;
    };
    let dt = exif::DateTime::from_ascii(parts.first()?).ok()?;
    // Reject impossible dates ("0000:00:00 00:00:00" and friends).
    chrono::NaiveDate::from_ymd_opt(dt.year.into(), dt.month.into(), dt.day.into())?;
    chrono::NaiveTime::from_hms_opt(dt.hour.into(), dt.minute.into(), dt.second.into())?;
    Some(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}",
        dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second
    ))
}

/// "Make Model", or just the model when it already names the make ("Canon" + "Canon EOS R5",
/// or "NIKON CORPORATION" + "NIKON D850").
pub(crate) fn camera(make: Option<String>, model: Option<String>) -> Option<String> {
    match (make, model) {
        (Some(make), Some(model)) => {
            let m = model.to_lowercase();
            let mk = make.to_lowercase();
            let first_word = mk.split_whitespace().next().unwrap_or_default();
            let names = |prefix: &str| {
                !prefix.is_empty()
                    && m.starts_with(prefix)
                    && m[prefix.len()..]
                        .chars()
                        .next()
                        .is_none_or(|c| !c.is_alphanumeric())
            };
            if names(&mk) || names(first_word) {
                Some(model)
            } else {
                Some(format!("{make} {model}"))
            }
        }
        (Some(one), None) | (None, Some(one)) => Some(one),
        (None, None) => None,
    }
}

fn gps_coord(exif: &exif::Exif, tag: Tag, ref_tag: Tag, negative: char, limit: f64) -> Option<f64> {
    let field = exif.get_field(tag, In::PRIMARY)?;
    let Value::Rational(parts) = &field.value else {
        return None;
    };
    let part = |i: usize| -> Option<f64> {
        match parts.get(i) {
            None => Some(0.0),
            Some(r) if r.denom == 0 => None,
            Some(r) => Some(r.to_f64()),
        }
    };
    if parts.is_empty() {
        return None;
    }
    let mut v = part(0)? + part(1)? / 60.0 + part(2)? / 3600.0;
    let reference = ascii(exif, ref_tag).and_then(|s| s.chars().next());
    if reference.is_some_and(|c| c.eq_ignore_ascii_case(&negative)) {
        v = -v;
    }
    (v.is_finite() && v.abs() <= limit).then_some(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn camera_names_are_deduplicated() {
        let s = |v: &str| Some(v.to_string());
        assert_eq!(camera(s("Canon"), s("Canon EOS R5")), s("Canon EOS R5"));
        assert_eq!(
            camera(s("NIKON CORPORATION"), s("NIKON D850")),
            s("NIKON D850")
        );
        assert_eq!(
            camera(s("Apple"), s("iPhone 13 Pro")),
            s("Apple iPhone 13 Pro")
        );
        assert_eq!(camera(s("FUJIFILM"), s("X-T4")), s("FUJIFILM X-T4"));
        assert_eq!(camera(s("Leica"), s("Leicaflex")), s("Leica Leicaflex"));
        assert_eq!(camera(None, s("X100V")), s("X100V"));
        assert_eq!(camera(s("SONY"), None), s("SONY"));
        assert_eq!(camera(None, None), None);
    }

    #[test]
    fn garbage_has_no_exif() {
        assert_eq!(read(b""), None);
        assert_eq!(read(b"not an image at all"), None);
        assert_eq!(
            orientation(&[0xFF, 0xD8, 0xFF, 0xE1, 0x00]),
            ExifOrientation::NORMAL
        );
    }
}
