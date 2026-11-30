//! Windows Imaging Component decoding for HEIC, HEIF, and AVIF, from bytes in memory.
//!
//! The codecs come from the Store extensions (HEIF Image Extensions + HEVC Video Extensions,
//! AV1 Video Extension). When a codec is missing, WIC cannot create a decoder and we return
//! `MediaError::CodecMissing`.
//!
//! COM is initialized once per thread (multithreaded apartment; a thread that already chose
//! another apartment is used as it is) and the imaging factory is cached per thread.

use std::cell::RefCell;
use std::marker::PhantomData;

use archilog_core::geometry::ExifOrientation;
use image::RgbaImage;
use windows::Win32::Foundation::{
    RPC_E_CHANGED_MODE, WINCODEC_ERR_COMPONENTNOTFOUND, WINCODEC_ERR_UNSUPPORTEDOPERATION,
};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppBGRA, GUID_WICPixelFormat32bppRGBA,
    IWICBitmapDecoder, IWICBitmapFrameDecode, IWICImagingFactory, IWICPalette, IWICStream,
    WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
};
use windows::Win32::System::Com::StructuredStorage::{PROPVARIANT, PropVariantClear};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};
use windows::Win32::System::Variant::VT_UI2;
use windows::core::{GUID, HRESULT, PCWSTR, w};

use crate::{MediaError, MediaResult};

/// Media Foundation could not find a decoder (HEVC or AV1 video extension missing).
const MF_E_TOPO_CODEC_NOT_FOUND: HRESULT = HRESULT(0xC00D_5212_u32 as i32);
/// Largest pixel buffer accepted (bytes).
const MAX_PIXEL_BYTES: u64 = 1 << 30;

/// Header facts from WIC.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WicInfo {
    /// Raw (stored) size of the first frame.
    pub width: u32,
    pub height: u32,
    pub orientation: ExifOrientation,
}

/// A decoded first frame in raw orientation.
pub struct WicImage {
    pub image: RgbaImage,
    pub orientation: ExifOrientation,
}

/// Size and orientation without decoding pixels.
pub fn probe(bytes: &[u8], ext: &str) -> MediaResult<WicInfo> {
    with_factory(ext, |factory| {
        let frame = Frame::open(factory, bytes, ext)?;
        let (width, height) = frame.size(ext)?;
        Ok(WicInfo {
            width,
            height,
            orientation: frame.orientation(),
        })
    })
}

/// Decode the first frame to 8-bit RGBA.
pub fn decode(bytes: &[u8], ext: &str) -> MediaResult<WicImage> {
    with_factory(ext, |factory| {
        let frame = Frame::open(factory, bytes, ext)?;
        let (w, h) = frame.size(ext)?;
        let len = u64::from(w) * u64::from(h) * 4;
        if len > MAX_PIXEL_BYTES {
            return Err(MediaError::Unsupported(format!(
                "{ext}: image too large ({w}x{h})"
            )));
        }
        let mut buf = vec![0u8; len as usize];
        let stride = w * 4;
        match frame.copy_pixels(factory, &GUID_WICPixelFormat32bppRGBA, stride, &mut buf) {
            Ok(()) => {}
            Err(_) => {
                // Older converters may not reach RGBA directly: go through BGRA and swap.
                frame
                    .copy_pixels(factory, &GUID_WICPixelFormat32bppBGRA, stride, &mut buf)
                    .map_err(|e| map_error(&e, bytes, ext))?;
                for px in buf.as_chunks_mut::<4>().0 {
                    px.swap(0, 2);
                }
            }
        }
        let image = RgbaImage::from_raw(w, h, buf)
            .ok_or_else(|| MediaError::Corrupt(format!("{ext}: pixel buffer size mismatch")))?;
        Ok(WicImage {
            image,
            orientation: frame.orientation(),
        })
    })
}

/// The first frame of a decoder reading from `bytes`. The stream points into `bytes` without
/// copying, so the frame must not outlive them (enforced by the lifetime).
struct Frame<'a> {
    // Field order is drop order: frame, then decoder, then stream.
    frame: IWICBitmapFrameDecode,
    _decoder: IWICBitmapDecoder,
    _stream: IWICStream,
    _bytes: PhantomData<&'a [u8]>,
}

impl<'a> Frame<'a> {
    fn open(factory: &IWICImagingFactory, bytes: &'a [u8], ext: &str) -> MediaResult<Self> {
        if u32::try_from(bytes.len()).is_err() {
            return Err(MediaError::Unsupported(format!(
                "{ext}: file larger than 4 GB"
            )));
        }
        // SAFETY: plain COM calls on valid interfaces; `bytes` outlives the stream (see the
        // struct's lifetime), and InitializeFromMemory only reads from it.
        unsafe {
            let stream = factory
                .CreateStream()
                .map_err(|e| map_error(&e, bytes, ext))?;
            stream
                .InitializeFromMemory(bytes)
                .map_err(|e| map_error(&e, bytes, ext))?;
            let decoder = factory
                .CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)
                .map_err(|e| map_error(&e, bytes, ext))?;
            let frame = decoder.GetFrame(0).map_err(|e| map_error(&e, bytes, ext))?;
            Ok(Self {
                frame,
                _decoder: decoder,
                _stream: stream,
                _bytes: PhantomData,
            })
        }
    }

    fn size(&self, ext: &str) -> MediaResult<(u32, u32)> {
        let (mut w, mut h) = (0u32, 0u32);
        // SAFETY: valid interface, out-pointers to locals.
        unsafe { self.frame.GetSize(&mut w, &mut h) }
            .map_err(|e| MediaError::Corrupt(format!("{ext}: {e}")))?;
        if w == 0 || h == 0 {
            return Err(MediaError::Corrupt(format!("{ext}: zero-sized image")));
        }
        Ok((w, h))
    }

    fn copy_pixels(
        &self,
        factory: &IWICImagingFactory,
        format: &GUID,
        stride: u32,
        buf: &mut [u8],
    ) -> windows::core::Result<()> {
        // SAFETY: valid interfaces; `buf` holds stride * height bytes.
        unsafe {
            let converter = factory.CreateFormatConverter()?;
            converter.Initialize(
                &self.frame,
                format,
                WICBitmapDitherTypeNone,
                None::<&IWICPalette>,
                0.0,
                WICBitmapPaletteTypeCustom,
            )?;
            converter.CopyPixels(std::ptr::null(), stride, buf)
        }
    }

    /// Orientation still to apply, from the `System.Photo.Orientation` policy; 1 when absent.
    ///
    /// Measured with the Windows HEIF codec: the decoder applies the container's `irot`/`imir`
    /// transforms itself (the frame size comes back rotated) and then reports 1 here. An EXIF
    /// orientation tag inside a HEIC is deliberately NOT read (`/ifd/{ushort=274}`): HEIF
    /// readers must ignore it in favour of `irot`/`imir`, and applying it on top of the
    /// decoder's transform would rotate iPhone photos twice.
    fn orientation(&self) -> ExifOrientation {
        // SAFETY: valid interface; the PROPVARIANT read is cleared.
        unsafe {
            let Ok(reader) = self.frame.GetMetadataQueryReader() else {
                return ExifOrientation::NORMAL;
            };
            match read_u16(&reader, w!("System.Photo.Orientation")) {
                Some(v) if (1..=8).contains(&v) => ExifOrientation::new(v),
                _ => ExifOrientation::NORMAL,
            }
        }
    }
}

/// Read a VT_UI2 metadata value.
unsafe fn read_u16(
    reader: &windows::Win32::Graphics::Imaging::IWICMetadataQueryReader,
    name: PCWSTR,
) -> Option<u16> {
    let mut pv = PROPVARIANT::default();
    // SAFETY: `pv` is a valid out PROPVARIANT; it is cleared before returning.
    unsafe {
        reader.GetMetadataByName(name, &mut pv).ok()?;
        let inner = &pv.Anonymous.Anonymous;
        let v = (inner.vt == VT_UI2).then(|| inner.Anonymous.uiVal);
        let _ = PropVariantClear(&mut pv);
        v
    }
}

/// Map a WIC failure: a missing component for a file that looks like HEIF/AVIF means the codec
/// is not installed; anything else is a broken file.
fn map_error(e: &windows::core::Error, bytes: &[u8], ext: &str) -> MediaError {
    let code = e.code();
    let codec_missing = code == WINCODEC_ERR_COMPONENTNOTFOUND
        || code == MF_E_TOPO_CODEC_NOT_FOUND
        || code == WINCODEC_ERR_UNSUPPORTEDOPERATION;
    if codec_missing && looks_like_heif(bytes) {
        MediaError::CodecMissing(ext.to_ascii_lowercase())
    } else {
        MediaError::Corrupt(format!("{ext}: {} ({:#010x})", e.message(), code.0 as u32))
    }
}

/// An ISO-BMFF file that starts with an `ftyp` box.
fn looks_like_heif(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && &bytes[4..8] == b"ftyp"
}

/// COM for this thread and a cached imaging factory. Dropped at thread exit: the factory is
/// released before COM is uninitialized (field order).
struct WicThread {
    factory: IWICImagingFactory,
    _com: ComInit,
}

struct ComInit {
    owned: bool,
}

impl Drop for ComInit {
    fn drop(&mut self) {
        if self.owned {
            // SAFETY: balances the successful CoInitializeEx on this thread.
            unsafe { CoUninitialize() };
        }
    }
}

thread_local! {
    static WIC: RefCell<Option<WicThread>> = const { RefCell::new(None) };
}

fn with_factory<T>(
    ext: &str,
    f: impl FnOnce(&IWICImagingFactory) -> MediaResult<T>,
) -> MediaResult<T> {
    WIC.with(|cell| {
        let mut slot = cell.borrow_mut();
        if slot.is_none() {
            // SAFETY: COM initialization for the current thread.
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            if hr.is_err() && hr != RPC_E_CHANGED_MODE {
                return Err(MediaError::CodecMissing(format!(
                    "{ext} (COM unavailable: {hr:?})"
                )));
            }
            // S_OK and S_FALSE must be balanced; RPC_E_CHANGED_MODE must not.
            let com = ComInit { owned: hr.is_ok() };
            // SAFETY: creating the in-process WIC factory.
            let factory: IWICImagingFactory = unsafe {
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)
            }
            .map_err(|e| MediaError::CodecMissing(format!("{ext} (WIC unavailable: {e})")))?;
            *slot = Some(WicThread { factory, _com: com });
        }
        let wic = slot
            .as_ref()
            .ok_or_else(|| MediaError::CodecMissing(ext.into()))?;
        f(&wic.factory)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn garbage_is_corrupt_or_codec_missing() {
        for (bytes, ext) in [
            (&b"not an image"[..], "heic"),
            (b"\0\0\0\x18ftypheic\0\0\0\0mif1heic garbage", "heic"),
            (b"\0\0\0\x1cftypavif\0\0\0\0avifmif1miaf", "avif"),
        ] {
            let r = decode(bytes, ext);
            assert!(
                matches!(r, Err(MediaError::Corrupt(_) | MediaError::CodecMissing(_))),
                "{ext}: {:?}",
                r.err()
            );
            let r = probe(bytes, ext);
            assert!(matches!(
                r,
                Err(MediaError::Corrupt(_) | MediaError::CodecMissing(_))
            ));
        }
    }

    #[test]
    fn com_works_on_many_threads() {
        let handles: Vec<_> = (0..4)
            .map(|_| std::thread::spawn(|| probe(b"nope", "heic").is_err()))
            .collect();
        for h in handles {
            assert!(h.join().unwrap());
        }
    }
}
