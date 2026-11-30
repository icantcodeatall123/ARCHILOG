//! Content hashes.

/// BLAKE3 of the bytes, lowercase hex.
pub fn content_hash(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

/// Incremental hasher for large files read in chunks.
#[derive(Default)]
pub struct ContentHasher(blake3::Hasher);

impl ContentHasher {
    pub fn update(&mut self, chunk: &[u8]) {
        self.0.update(chunk);
    }
    pub fn finish(&self) -> String {
        self.0.finalize().to_hex().to_string()
    }
}
