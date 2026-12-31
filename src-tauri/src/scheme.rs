//! The `archilog` custom URI scheme: thumbnails, previews, crops, and originals by id.
//! WebView2 requests it as `http://archilog.localhost/<kind>/<id>?...`. URLs carry ids, never
//! paths. Originals are read through `archilog-index::source` (read-only, shared). Work runs off
//! the main thread; cache hits are read straight from disk.
//!
//! `/map/...` serves the offline basemap bundled with the app (resources/map): the PMTiles world
//! extract in byte ranges, and the label glyphs. Nothing is fetched from the network.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use archilog_core::geometry::NormRect;
use archilog_media::cache::DiskCache;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::state::AppState;

pub const SCHEME: &str = "archilog";
const JPEG_Q: u8 = 85;
/// Twice the size of a tile in the import grid, for screens with small pixels.
const CARD_SIZE: u32 = 360;

pub fn handle<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        if let Some(rel) = request.uri().path().strip_prefix("/map/") {
            let dir = app.path().resource_dir().map(|d| d.join("map"));
            let response = match dir {
                Ok(dir) => serve_map(dir, rel.to_string(), &request).await,
                Err(_) => text(StatusCode::SERVICE_UNAVAILABLE, "no resources"),
            };
            responder.respond(response);
            return;
        }
        let response = match app.try_state::<AppState>() {
            Some(state) => {
                state.dev_delay().await;
                serve(&state, request.uri())
                    .await
                    .unwrap_or_else(|(code, msg)| text(code, &msg))
            }
            None => text(StatusCode::SERVICE_UNAVAILABLE, "starting"),
        };
        responder.respond(response);
    });
}

type Served = Result<Response<Vec<u8>>, (StatusCode, String)>;

fn text(code: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(code)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "no-store")
        .body(msg.as_bytes().to_vec())
        .expect("static response")
}

fn image(bytes: Vec<u8>, mime: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        // URLs carry the content hash or box version, so a cached response never goes stale.
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .body(bytes)
        .expect("image response")
}

/// Answer a CORS preflight: map tiles are fetched with a Range header.
fn preflight() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, OPTIONS")
        .header(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            "Range, If-Match, If-None-Match",
        )
        .header(header::ACCESS_CONTROL_MAX_AGE, "86400")
        .body(Vec::new())
        .expect("static response")
}

/// Percent-decode a URL path (font stacks have spaces).
fn decode_path(p: &str) -> String {
    let b = p.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && let Some(v) = b
                .get(i + 1..i + 3)
                .and_then(|h| std::str::from_utf8(h).ok())
                .and_then(|h| u8::from_str_radix(h, 16).ok())
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A path inside the map folder: plain names only, no `..`, drive letters, or backslashes.
fn map_path(dir: &Path, rel: &str) -> Option<PathBuf> {
    let rel = decode_path(rel);
    let parts: Vec<&str> = rel.split('/').collect();
    let ok = !parts.is_empty()
        && parts
            .iter()
            .all(|p| !p.is_empty() && *p != "." && *p != ".." && !p.contains(['\\', ':']));
    ok.then(|| parts.iter().fold(dir.to_path_buf(), |acc, p| acc.join(p)))
}

/// `bytes=start-end` (end optional) → an inclusive range within `len`.
fn parse_range(v: &str, len: u64) -> Option<(u64, u64)> {
    let (a, b) = v.trim().strip_prefix("bytes=")?.split_once('-')?;
    let start: u64 = a.trim().parse().ok()?;
    let end = match b.trim() {
        "" => len.checked_sub(1)?,
        e => e.parse::<u64>().ok()?.min(len.checked_sub(1)?),
    };
    (start <= end).then_some((start, end))
}

async fn serve_map(dir: PathBuf, rel: String, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() == tauri::http::Method::OPTIONS {
        return preflight();
    }
    let Some(path) = map_path(&dir, &rel) else {
        return text(StatusCode::BAD_REQUEST, "bad path");
    };
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let glyphs = rel.ends_with(".pbf");
    let read = tokio::task::spawn_blocking(
        move || -> std::io::Result<(Vec<u8>, Option<(u64, u64, u64)>)> {
            let mut f = std::fs::File::open(&path)?;
            let len = f.metadata()?.len();
            match range.as_deref().and_then(|r| parse_range(r, len)) {
                Some((start, end)) => {
                    let mut buf = vec![0u8; (end - start + 1) as usize];
                    f.seek(SeekFrom::Start(start))?;
                    f.read_exact(&mut buf)?;
                    Ok((buf, Some((start, end, len))))
                }
                None => {
                    let mut buf = Vec::with_capacity(len as usize);
                    f.read_to_end(&mut buf)?;
                    Ok((buf, None))
                }
            }
        },
    )
    .await;
    let mime = if glyphs {
        "application/x-protobuf"
    } else {
        "application/octet-stream"
    };
    let base = || {
        Response::builder()
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(
                header::ACCESS_CONTROL_EXPOSE_HEADERS,
                "Content-Range, Content-Length",
            )
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CACHE_CONTROL, "public, max-age=86400")
    };
    match read {
        Ok(Ok((bytes, Some((start, end, len))))) => base()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"))
            .body(bytes)
            .expect("map response"),
        Ok(Ok((bytes, None))) => base()
            .status(StatusCode::OK)
            .body(bytes)
            .expect("map response"),
        // Glyph ranges outside the bundled Latin set: an empty set, so labels still draw.
        Ok(Err(_)) if glyphs => base()
            .status(StatusCode::OK)
            .body(Vec::new())
            .expect("map response"),
        Ok(Err(_)) => text(StatusCode::NOT_FOUND, "not found"),
        Err(e) => text(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

fn mime_for(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        _ => "application/octet-stream",
    }
}

fn param<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query
        .split('&')
        .find_map(|kv| kv.strip_prefix(key)?.strip_prefix('='))
}

fn internal(e: impl std::fmt::Display) -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

async fn serve(state: &AppState, uri: &tauri::http::Uri) -> Served {
    let path = uri.path().trim_start_matches('/');
    let query = uri.query().unwrap_or("");
    let (kind, id) = path
        .split_once('/')
        .ok_or((StatusCode::BAD_REQUEST, "bad path".into()))?;
    let svc = state
        .index
        .get()
        .ok_or((StatusCode::SERVICE_UNAVAILABLE, "starting".to_string()))?;
    let cache = svc.cache.clone();
    match kind {
        "thumb" => {
            let size = param(query, "s")
                .and_then(|s| s.parse().ok())
                .unwrap_or(512u32)
                .clamp(64, 2048);
            resized(state, &cache, "thumb", id, size).await
        }
        "preview" => resized(state, &cache, "preview", id, 2560).await,
        "original" => original(state, id).await,
        "crop" => {
            let size = param(query, "s")
                .and_then(|s| s.parse().ok())
                .unwrap_or(512u32)
                .clamp(64, 4096);
            let pad = param(query, "p")
                .and_then(|s| s.parse().ok())
                .unwrap_or(0u32)
                .min(50);
            crop(state, &cache, id, size, pad).await
        }
        "piece" => {
            let size = param(query, "s")
                .and_then(|s| s.parse().ok())
                .unwrap_or(512u32)
                .clamp(64, 4096);
            piece(state, &cache, id, size).await
        }
        // A photo on a memory card, by the id it was listed with (D-173).
        "card" => match state.cards.thumb(id, CARD_SIZE).await {
            Some(Ok(e)) => Ok(image(e.bytes, e.mime)),
            Some(Err(e)) => Err((StatusCode::UNPROCESSABLE_ENTITY, e)),
            None => Err((StatusCode::NOT_FOUND, "not on the card".into())),
        },
        _ => Err((StatusCode::NOT_FOUND, "unknown kind".into())),
    }
}

/// Read the primary file of an asset through the read-only source module.
async fn read_original(
    state: &AppState,
    asset_id: &str,
) -> Result<(Vec<u8>, String, String), (StatusCode, String)> {
    let pf = state
        .store
        .primary_file(asset_id)
        .await
        .map_err(internal)?
        .ok_or((StatusCode::NOT_FOUND, "no file".to_string()))?;
    if pf.root_status == "offline" {
        return Err((StatusCode::SERVICE_UNAVAILABLE, "offline".into()));
    }
    if pf.status == "missing" {
        return Err((StatusCode::NOT_FOUND, "missing".into()));
    }
    let allow_cloud = false;
    let path = pf.path.clone();
    let bytes = tokio::task::spawn_blocking(move || {
        archilog_index::source::read_all(Path::new(&path), allow_cloud)
    })
    .await
    .map_err(internal)?
    .map_err(|e| (StatusCode::NOT_FOUND, e.to_string()))?;
    Ok((bytes, pf.ext, pf.content_hash))
}

async fn resized(
    state: &AppState,
    cache: &Arc<DiskCache>,
    kind: &str,
    asset_id: &str,
    size: u32,
) -> Served {
    let hash = state
        .store
        .asset_hash(asset_id)
        .await
        .map_err(internal)?
        .ok_or((StatusCode::NOT_FOUND, "no image".to_string()))?;
    if let Some((entry, rel)) = state
        .store
        .cache_lookup(kind, asset_id, size, 0, 0, &hash)
        .await
        .map_err(internal)?
        && let Some(bytes) = cache.read(Path::new(&rel))
    {
        let _ = state.store.cache_touch(&entry).await;
        let mime = if rel.ends_with(".png") {
            "image/png"
        } else {
            "image/jpeg"
        };
        return Ok(image(bytes, mime));
    }
    let (bytes, ext, _) = read_original(state, asset_id).await?;
    let enc = tokio::task::spawn_blocking(move || {
        archilog_media::render_resized(&bytes, &ext, size, JPEG_Q)
    })
    .await
    .map_err(internal)?
    .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e.to_string()))?;
    let short = &hash[..12.min(hash.len())];
    let folder = if kind == "thumb" {
        "thumbs"
    } else {
        "previews"
    };
    let rel = DiskCache::relative_path(
        folder,
        asset_id,
        &format!("{asset_id}-{short}-{size}.{}", enc.ext),
    );
    if cache.write(&rel, &enc.bytes).is_ok() {
        let _ = state
            .store
            .cache_put(
                kind,
                asset_id,
                size,
                0,
                0,
                &hash,
                &rel.to_string_lossy(),
                enc.bytes.len() as u64,
            )
            .await;
    }
    Ok(image(enc.bytes, enc.mime))
}

async fn original(state: &AppState, asset_id: &str) -> Served {
    let (bytes, ext, _) = read_original(state, asset_id).await?;
    match ext.as_str() {
        // The WebView shows these directly (it applies EXIF orientation itself).
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "avif" => {
            Ok(image(bytes, mime_for(&ext)))
        }
        // TIFF and HEIC/HEIF are converted at full size.
        _ => {
            let enc = tokio::task::spawn_blocking(move || {
                archilog_media::render_resized(&bytes, &ext, u32::MAX, 92)
            })
            .await
            .map_err(internal)?
            .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e.to_string()))?;
            Ok(image(enc.bytes, enc.mime))
        }
    }
}

async fn crop(
    state: &AppState,
    cache: &Arc<DiskCache>,
    region_id: &str,
    size: u32,
    pad_pct: u32,
) -> Served {
    let (asset_id, rect, version) = state
        .store
        .region_for_crop(region_id)
        .await
        .map_err(internal)?
        .ok_or((StatusCode::NOT_FOUND, "no box".to_string()))?;
    let cut = Cut {
        kind: "crop",
        folder: "crops",
        owner_id: region_id,
        asset_id: &asset_id,
        rect,
        version,
        pad_pct,
    };
    cut_out(state, cache, cut, size).await
}

/// An image framed to its piece (D-170); the whole image when it has no frame (any more).
async fn piece(state: &AppState, cache: &Arc<DiskCache>, asset_id: &str, size: u32) -> Served {
    let Some(rect) = state.store.piece_of(asset_id).await.map_err(internal)? else {
        return resized(state, cache, "thumb", asset_id, size).await;
    };
    let cut = Cut {
        kind: "piece",
        folder: "pieces",
        owner_id: asset_id,
        asset_id,
        rect,
        version: i64::from(rect.version()),
        pad_pct: 0,
    };
    cut_out(state, cache, cut, size).await
}

/// A part of an image, as it is kept in the cache.
struct Cut<'a> {
    kind: &'static str,
    folder: &'static str,
    owner_id: &'a str,
    asset_id: &'a str,
    rect: NormRect,
    version: i64,
    pad_pct: u32,
}

async fn cut_out(state: &AppState, cache: &Arc<DiskCache>, cut: Cut<'_>, size: u32) -> Served {
    let Cut {
        kind,
        folder,
        owner_id,
        asset_id,
        rect,
        version,
        pad_pct,
    } = cut;
    let hash = state
        .store
        .asset_hash(asset_id)
        .await
        .map_err(internal)?
        .unwrap_or_default();
    if let Some((entry, rel)) = state
        .store
        .cache_lookup(kind, owner_id, size, pad_pct, version, &hash)
        .await
        .map_err(internal)?
        && let Some(bytes) = cache.read(Path::new(&rel))
    {
        let _ = state.store.cache_touch(&entry).await;
        let mime = if rel.ends_with(".png") {
            "image/png"
        } else {
            "image/jpeg"
        };
        return Ok(image(bytes, mime));
    }
    let (bytes, ext, _) = read_original(state, asset_id).await?;
    let padding = f64::from(pad_pct) / 100.0;
    let enc = tokio::task::spawn_blocking(move || {
        archilog_media::render_crop(&bytes, &ext, rect, padding, size, JPEG_Q)
    })
    .await
    .map_err(internal)?
    .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e.to_string()))?;
    let short = &hash[..12.min(hash.len())];
    let rel = DiskCache::relative_path(
        folder,
        owner_id,
        &format!(
            "{owner_id}-v{version}-{short}-{size}-p{pad_pct}.{}",
            enc.ext
        ),
    );
    if cache.write(&rel, &enc.bytes).is_ok() {
        let _ = state
            .store
            .cache_put(
                kind,
                owner_id,
                size,
                pad_pct,
                version,
                &hash,
                &rel.to_string_lossy(),
                enc.bytes.len() as u64,
            )
            .await;
    }
    Ok(image(enc.bytes, enc.mime))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-16383", 100_000), Some((0, 16383)));
        assert_eq!(parse_range("bytes=10-", 100), Some((10, 99)));
        assert_eq!(parse_range("bytes=90-500", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=50-10", 100), None);
        assert_eq!(parse_range("bytes=0-0", 0), None);
        assert_eq!(parse_range("items=0-1", 100), None);
    }

    #[test]
    fn map_paths_stay_inside_the_folder() {
        let dir = Path::new("C:/res/map");
        assert_eq!(
            map_path(dir, "world.pmtiles"),
            Some(dir.join("world.pmtiles"))
        );
        assert_eq!(
            map_path(dir, "fonts/Noto%20Sans%20Regular/0-255.pbf"),
            Some(
                dir.join("fonts")
                    .join("Noto Sans Regular")
                    .join("0-255.pbf")
            )
        );
        for bad in [
            "../secret",
            "fonts/../../x",
            "%2e%2e/x",
            "C:/Windows",
            r"a\b",
            "",
            "fonts//x",
        ] {
            assert_eq!(map_path(dir, bad), None, "{bad}");
        }
    }
}
