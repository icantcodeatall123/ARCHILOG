//! XMP packet reading (placeholder; implemented in Phase 2).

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

pub fn read(_bytes: &[u8]) -> Option<XmpData> {
    None
}
