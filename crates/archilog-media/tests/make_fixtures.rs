//! Generator for the committed fixtures in `tests/fixtures/`. Run on purpose with:
//!
//! ```text
//! cargo test -p archilog-media --test make_fixtures -- --ignored
//! ```
//!
//! It lives in `tests/` (not `examples/`) because test code is an allowlisted writer in the
//! read-only source scan (docs/DATA_SAFETY.md). Output is deterministic except `sample.heic`,
//! which is written by the Windows HEIF encoder when it is installed.

use std::io::Cursor;
use std::path::PathBuf;

use archilog_core::geometry::ExifOrientation;
use image::codecs::gif::GifEncoder;
use image::codecs::webp::WebPEncoder;
use image::{Delay, Frame, ImageEncoder, Rgb, RgbImage, Rgba, RgbaImage};

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
}

fn save(name: &str, bytes: &[u8]) {
    std::fs::write(dir().join(name), bytes).unwrap();
}

const GRAY: [u8; 3] = [128, 128, 128];
const RED: [u8; 3] = [255, 0, 0];

/// The oriented test picture: 120x80 mid-gray with a red 24x24 marker at (12, 12).
fn oriented_pixel(ox: u32, oy: u32) -> [u8; 3] {
    if (12..36).contains(&ox) && (12..36).contains(&oy) {
        RED
    } else {
        GRAY
    }
}

/// The stored pixel grid for orientation `o`: each raw pixel takes the color of the oriented
/// pixel it lands on.
fn raw_grid(o: ExifOrientation) -> RgbImage {
    let (rw, rh) = if o.swaps_dims() { (80, 120) } else { (120, 80) };
    RgbImage::from_fn(rw, rh, |rx, ry| {
        let (ox, oy) = o.raw_to_oriented(
            f64::from(rx) + 0.5,
            f64::from(ry) + 0.5,
            f64::from(rw),
            f64::from(rh),
        );
        Rgb(oriented_pixel(ox.floor() as u32, oy.floor() as u32))
    })
}

fn baseline_jpeg(img: &RgbImage, quality: u8) -> Vec<u8> {
    let mut out = Vec::new();
    let enc = jpeg_encoder::Encoder::new(&mut out, quality);
    enc.encode(
        img.as_raw(),
        img.width() as u16,
        img.height() as u16,
        jpeg_encoder::ColorType::Rgb,
    )
    .unwrap();
    out
}

/// Insert a marker segment right after SOI.
fn insert_after_soi(jpeg: &[u8], segment: &[u8]) -> Vec<u8> {
    assert_eq!(&jpeg[..2], &[0xFF, 0xD8]);
    let mut out = jpeg[..2].to_vec();
    out.extend_from_slice(segment);
    out.extend_from_slice(&jpeg[2..]);
    out
}

fn app1(payload: &[u8]) -> Vec<u8> {
    let mut seg = vec![0xFF, 0xE1];
    seg.extend_from_slice(&u16::try_from(payload.len() + 2).unwrap().to_be_bytes());
    seg.extend_from_slice(payload);
    seg
}

/// A minimal EXIF APP1 payload by hand: TIFF header + IFD0 with one Orientation entry.
fn exif_orientation_payload(orientation: u16, little_endian: bool) -> Vec<u8> {
    let u16b = |v: u16| {
        if little_endian {
            v.to_le_bytes()
        } else {
            v.to_be_bytes()
        }
    };
    let u32b = |v: u32| {
        if little_endian {
            v.to_le_bytes()
        } else {
            v.to_be_bytes()
        }
    };
    let mut p = b"Exif\0\0".to_vec();
    p.extend_from_slice(if little_endian { b"II" } else { b"MM" });
    p.extend_from_slice(&u16b(42));
    p.extend_from_slice(&u32b(8)); // IFD0 offset
    p.extend_from_slice(&u16b(1)); // one entry
    p.extend_from_slice(&u16b(0x0112)); // Orientation
    p.extend_from_slice(&u16b(3)); // SHORT
    p.extend_from_slice(&u32b(1)); // count
    p.extend_from_slice(&u16b(orientation));
    p.extend_from_slice(&[0, 0]); // value padded to 4 bytes
    p.extend_from_slice(&u32b(0)); // no next IFD
    p
}

/// A fuller EXIF block (date, camera, lens, GPS) written with kamadak-exif.
fn exif_full_payload() -> Vec<u8> {
    use exif::{Field, In, Rational, Tag, Value};
    let ascii = |tag, s: &str| Field {
        tag,
        ifd_num: In::PRIMARY,
        value: Value::Ascii(vec![s.as_bytes().to_vec()]),
    };
    let dms = |tag, d: u32, m: u32, s100: u32| Field {
        tag,
        ifd_num: In::PRIMARY,
        value: Value::Rational(vec![
            Rational { num: d, denom: 1 },
            Rational { num: m, denom: 1 },
            Rational {
                num: s100,
                denom: 100,
            },
        ]),
    };
    let fields = [
        ascii(Tag::Make, "Canon"),
        ascii(Tag::Model, "Canon EOS 5D Mark IV"),
        ascii(Tag::LensModel, "EF24-70mm f/2.8L II USM"),
        ascii(Tag::DateTimeOriginal, "2021:06:15 14:30:05"),
        Field {
            tag: Tag::Orientation,
            ifd_num: In::PRIMARY,
            value: Value::Short(vec![1]),
        },
        // Sydney Opera House: 33°51'25.00" S, 151°12'55.00" E.
        ascii(Tag::GPSLatitudeRef, "S"),
        dms(Tag::GPSLatitude, 33, 51, 2500),
        ascii(Tag::GPSLongitudeRef, "E"),
        dms(Tag::GPSLongitude, 151, 12, 5500),
    ];
    let mut writer = exif::experimental::Writer::new();
    for f in &fields {
        writer.push_field(f);
    }
    let mut buf = Cursor::new(Vec::new());
    writer.write(&mut buf, false).unwrap();
    let mut p = b"Exif\0\0".to_vec();
    p.extend_from_slice(&buf.into_inner());
    p
}

const XMP_PACKET: &str = r#"<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Archilog fixture">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:lr="http://ns.adobe.com/lightroom/1.0/"
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    photoshop:Credit="Studio">
   <dc:subject>
    <rdf:Bag>
     <rdf:li>Beam</rdf:li>
     <rdf:li>Glulam</rdf:li>
    </rdf:Bag>
   </dc:subject>
   <lr:hierarchicalSubject>
    <rdf:Bag>
     <rdf:li>Elements|Structure|Beam</rdf:li>
    </rdf:Bag>
   </lr:hierarchicalSubject>
   <dc:title>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">Ridge</rdf:li>
    </rdf:Alt>
   </dc:title>
   <dc:creator>
    <rdf:Seq>
     <rdf:li>Hélène Binet</rdf:li>
    </rdf:Seq>
   </dc:creator>
   <photoshop:Source>Book</photoshop:Source>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>"#;

fn split(w: u32, h: u32, left: [u8; 3], right: [u8; 3]) -> RgbImage {
    RgbImage::from_fn(w, h, |x, _| Rgb(if x < w / 2 { left } else { right }))
}

#[test]
#[ignore = "writes the committed fixtures; run on purpose"]
fn make_fixtures() {
    std::fs::create_dir_all(dir()).unwrap();

    // Orientation set: baseline JPEG q95 of the raw grid + hand-written EXIF APP1 after SOI.
    for o in 1..=8u16 {
        let jpeg = baseline_jpeg(&raw_grid(ExifOrientation::new(o)), 95);
        let seg = app1(&exif_orientation_payload(o, o % 2 == 0));
        save(&format!("orient-{o}.jpg"), &insert_after_soi(&jpeg, &seg));
    }

    // RGBA with transparent areas: opaque blue left, half-transparent red band, clear right.
    let alpha = RgbaImage::from_fn(64, 48, |x, _| match x {
        0..24 => Rgba([0, 0, 255, 255]),
        24..40 => Rgba([255, 0, 0, 128]),
        _ => Rgba([0, 0, 0, 0]),
    });
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(alpha.as_raw(), 64, 48, image::ExtendedColorType::Rgba8)
        .unwrap();
    save("alpha.png", &png);

    // 16-bit RGB TIFF: red left, (0, 0.5, 1.0) right.
    let sixteen: Vec<u16> = (0..48u32)
        .flat_map(|_| {
            (0..64u32).flat_map(|x| {
                if x < 32 {
                    [65535u16, 0, 0]
                } else {
                    [0, 32768, 65535]
                }
            })
        })
        .collect();
    let bytes: Vec<u8> = sixteen.iter().flat_map(|v| v.to_ne_bytes()).collect();
    let mut tif = Cursor::new(Vec::new());
    image::codecs::tiff::TiffEncoder::new(&mut tif)
        .write_image(&bytes, 64, 48, image::ExtendedColorType::Rgb16)
        .unwrap();
    save("sixteen.tif", &tif.into_inner());

    // CMYK JPEG (Adobe, inverted): cyan left, yellow right.
    let cmyk: Vec<u8> = (0..48u32)
        .flat_map(|_| {
            (0..64u32).flat_map(|x| {
                if x < 32 {
                    [255u8, 0, 0, 0]
                } else {
                    [0, 0, 255, 0]
                }
            })
        })
        .collect();
    let mut out = Vec::new();
    jpeg_encoder::Encoder::new(&mut out, 90)
        .encode(&cmyk, 64, 48, jpeg_encoder::ColorType::Cmyk)
        .unwrap();
    save("cmyk.jpg", &out);

    // Progressive JPEG: dark red left, dark blue right.
    let img = split(64, 48, [200, 30, 30], [30, 30, 200]);
    let mut out = Vec::new();
    let mut enc = jpeg_encoder::Encoder::new(&mut out, 90);
    enc.set_progressive(true);
    enc.encode(img.as_raw(), 64, 48, jpeg_encoder::ColorType::Rgb)
        .unwrap();
    save("progressive.jpg", &out);

    // Valid SOI, then garbage without markers, cut short.
    let mut corrupt = vec![0xFF, 0xD8];
    let mut seed = 0x1234_5678u32;
    for _ in 0..300 {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        corrupt.push(((seed >> 24) % 255) as u8);
    }
    save("corrupt.jpg", &corrupt);
    save("empty.jpg", &[]);

    // XMP packet in APP1.
    let mut payload = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
    payload.extend_from_slice(XMP_PACKET.as_bytes());
    let jpeg = baseline_jpeg(&RgbImage::from_pixel(32, 24, Rgb(GRAY)), 90);
    save("xmp.jpg", &insert_after_soi(&jpeg, &app1(&payload)));

    // EXIF with date, camera, lens, GPS.
    let jpeg = baseline_jpeg(&RgbImage::from_pixel(32, 24, Rgb([90, 120, 150])), 90);
    save(
        "exif.jpg",
        &insert_after_soi(&jpeg, &app1(&exif_full_payload())),
    );

    // Animated GIF: green first frame, magenta second.
    let mut gif = Vec::new();
    {
        let mut enc = GifEncoder::new(&mut gif);
        let delay = Delay::from_numer_denom_ms(100, 1);
        enc.encode_frames([
            Frame::from_parts(
                RgbaImage::from_pixel(40, 30, Rgba([0, 200, 0, 255])),
                0,
                0,
                delay,
            ),
            Frame::from_parts(
                RgbaImage::from_pixel(40, 30, Rgba([200, 0, 200, 255])),
                0,
                0,
                delay,
            ),
        ])
        .unwrap();
    }
    save("anim.gif", &gif);

    // BMP: yellow top half, black bottom half (BMP rows are stored bottom-up).
    let bmp_img = RgbImage::from_fn(40, 30, |_, y| {
        Rgb(if y < 15 { [255, 220, 0] } else { [0, 0, 0] })
    });
    let mut bmp = Cursor::new(Vec::new());
    image::codecs::bmp::BmpEncoder::new(&mut bmp)
        .write_image(bmp_img.as_raw(), 40, 30, image::ExtendedColorType::Rgb8)
        .unwrap();
    save("plain.bmp", &bmp.into_inner());

    // Lossless WebP: green left, purple right.
    let webp_img = split(40, 30, [10, 200, 10], [200, 10, 200]);
    let mut webp = Vec::new();
    WebPEncoder::new_lossless(&mut webp)
        .encode(webp_img.as_raw(), 40, 30, image::ExtendedColorType::Rgb8)
        .unwrap();
    save("lossless.webp", &webp);

    #[cfg(windows)]
    heic::make();
}

/// HEIC fixtures through the Windows HEIF encoder (HEIF Image Extensions + HEVC Video
/// Extensions). Skipped with a note when the encoder is not installed.
///
/// - `sample.heic`: 64x48, red left half, blue right half.
/// - `rotated.heic`: stored 64x48 with a red 16x16 marker top-left on gray, written with
///   `System.Photo.Orientation = 6`. The encoder stores that as an `irot` transform, so the
///   displayed image is 48x64 with the marker top-right.
#[cfg(windows)]
mod heic {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_ContainerFormatHeif, GUID_WICPixelFormat24bppBGR,
        IWICBitmapFrameEncode, IWICImagingFactory, WICBitmapEncoderNoCache,
    };
    use windows::Win32::System::Com::StructuredStorage::{
        CreateStreamOnHGlobal, IPropertyBag2, PROPVARIANT,
    };
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
        STREAM_SEEK_CUR, STREAM_SEEK_SET,
    };
    use windows::Win32::System::Variant::VT_UI2;
    use windows::core::w;

    const BGR_RED: [u8; 3] = [0, 0, 255];
    const BGR_BLUE: [u8; 3] = [255, 0, 0];
    const BGR_GRAY: [u8; 3] = [128, 128, 128];

    pub fn make() {
        let (w, h) = (64u32, 48u32);
        let halves: Vec<u8> = (0..h)
            .flat_map(|_| (0..w).flat_map(move |x| if x < w / 2 { BGR_RED } else { BGR_BLUE }))
            .collect();
        let marker: Vec<u8> = (0..h)
            .flat_map(|y| {
                (0..w).flat_map(move |x| if x < 16 && y < 16 { BGR_RED } else { BGR_GRAY })
            })
            .collect();
        for (name, bgr, orientation) in [
            ("sample.heic", &halves, None),
            ("rotated.heic", &marker, Some(6)),
        ] {
            match encode(w, h, bgr, orientation) {
                Ok(bytes) => super::save(name, &bytes),
                Err(e) => eprintln!("{name} not written (HEIF encoder unavailable): {e}"),
            }
        }
    }

    fn encode(
        w: u32,
        h: u32,
        bgr: &[u8],
        orientation: Option<u16>,
    ) -> windows::core::Result<Vec<u8>> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let factory: IWICImagingFactory =
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
            let stream = CreateStreamOnHGlobal(HGLOBAL::default(), true)?;
            let encoder = factory.CreateEncoder(&GUID_ContainerFormatHeif, std::ptr::null())?;
            encoder.Initialize(&stream, WICBitmapEncoderNoCache)?;
            let mut frame: Option<IWICBitmapFrameEncode> = None;
            let mut options: Option<IPropertyBag2> = None;
            encoder.CreateNewFrame(&mut frame, &mut options)?;
            let frame = frame
                .ok_or_else(|| windows::core::Error::from_hresult(windows::core::HRESULT(-1)))?;
            frame.Initialize(options.as_ref())?;
            frame.SetSize(w, h)?;
            if let Some(o) = orientation {
                let mut pv = PROPVARIANT::default();
                (*pv.Anonymous.Anonymous).vt = VT_UI2;
                (*pv.Anonymous.Anonymous).Anonymous.uiVal = o;
                frame
                    .GetMetadataQueryWriter()?
                    .SetMetadataByName(w!("System.Photo.Orientation"), &pv)?;
            }
            let bitmap =
                factory.CreateBitmapFromMemory(w, h, &GUID_WICPixelFormat24bppBGR, w * 3, bgr)?;
            frame.WriteSource(&bitmap, std::ptr::null())?;
            frame.Commit()?;
            encoder.Commit()?;
            let mut size = 0u64;
            stream.Seek(0, STREAM_SEEK_CUR, Some(&mut size))?;
            stream.Seek(0, STREAM_SEEK_SET, None)?;
            let mut out = vec![0u8; size as usize];
            let mut read = 0u32;
            stream
                .Read(out.as_mut_ptr().cast(), size as u32, Some(&mut read))
                .ok()?;
            out.truncate(read as usize);
            Ok(out)
        }
    }
}
