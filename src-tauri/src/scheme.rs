//! The `archilog` custom URI scheme: thumbnails, previews, crops, and originals by id.
//! WebView2 requests it as `http://archilog.localhost/<kind>/<id>?...`. URLs carry ids, never
//! paths. Originals are read through `archilog-index::source` (read-only, shared). Work runs off
//! the main thread; cache hits are read straight from disk.

use std::path::Path;
use std::sync::Arc;

use archilog_media::cache::DiskCache;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::state::AppState;

pub const SCHEME: &str = "archilog";
const JPEG_Q: u8 = 85;

pub fn handle<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn(async move {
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
    let hash = state
        .store
        .asset_hash(&asset_id)
        .await
        .map_err(internal)?
        .unwrap_or_default();
    if let Some((entry, rel)) = state
        .store
        .cache_lookup("crop", region_id, size, pad_pct, version, &hash)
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
    let (bytes, ext, _) = read_original(state, &asset_id).await?;
    let padding = f64::from(pad_pct) / 100.0;
    let enc = tokio::task::spawn_blocking(move || {
        archilog_media::render_crop(&bytes, &ext, rect, padding, size, JPEG_Q)
    })
    .await
    .map_err(internal)?
    .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e.to_string()))?;
    let short = &hash[..12.min(hash.len())];
    let rel = DiskCache::relative_path(
        "crops",
        region_id,
        &format!(
            "{region_id}-v{version}-{short}-{size}-p{pad_pct}.{}",
            enc.ext
        ),
    );
    if cache.write(&rel, &enc.bytes).is_ok() {
        let _ = state
            .store
            .cache_put(
                "crop",
                region_id,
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
